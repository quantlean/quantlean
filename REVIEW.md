# Код-ревью quantlean (leanjs), 2027-01-01

Цель: проверить гипотезу «на бэктестах показывает бред вместо нужных данных». Ревью кода, а не прогон тестов.

## Что было сделано

- Собран wasm-рантайм локально из `lean/upstream` @ `b07eecfc` + `lean/patches/lean-browser.patch`: .NET SDK 10.0.405, workload `wasm-tools`, два варианта: интерпретатор (`dotnet.native.wasm` 3 МБ) и AOT по умолчанию `quantlean build` (`dotnet.native.wasm` 52 МБ, 26 горячих сборок).
- Обе сборки проверены против эталонной статистики LEAN (`tests/regression/csharp.test.mjs`, сравнение строка в строку с `IRegressionAlgorithmDefinition`): `BasicTemplateAlgorithm`, `BasicTemplateDailyAlgorithm`, `WarmupAlgorithm` (интерпретатор), `BasicTemplateAlgorithm`, `BasicTemplateDailyAlgorithm`, `IndicatorSuiteAlgorithm` (AOT). Все совпали.
- Прочитаны полностью: `lib/engine`, `lib/bridge`, `lib/loader`, `lib/cli` (все команды), `lib/data`, `lib/report`, `lib/optimizer`, `lib/live`; C#: `Bridge/*`, `Providers/*`, `Live/*`, `Api/JsBases.cs`, `Wrappers/AlgorithmJsWrapper.cs`, `Tooling/DataTools.cs`, весь `lean-browser.patch`; `docs/01–08`, шаблоны, примеры.
- Написаны и прогнаны зонд-стратегии на TypeScript под `TZ=Europe/Moscow` (время, энумераторы, скрытые поля), на обеих сборках.

## Вердикт

Движок считает правильно. Патчи LEAN минимальны и условны (`OperatingSystem.IsBrowser()`), синхронизатор шагов не меняет поток данных, маршалинг чисел корректен (`decimal` ↔ `double` с 15 значащими цифрами), `DateTime.Kind` переносится, `known-failures.json` пуст, 768 регрессионных алгоритмов в CI, мои 6 прогонов сходятся с C#-эталоном до последнего знака.

«Бред» в результатах почти наверняка возникает на стыке JS ↔ движок и на входных данных, и все эти места объединяет одно: тесты и CI их не ловят, потому что бегут в UTC на данных из репозитория LEAN. Ниже находки по убыванию важности.

---

## 1. [Высокая] `Date` несёт время биржи в UTC-полях: все локальные геттеры врут на любой машине не в UTC

`Marshal.Encode` (`lean/Lean.Node/Bridge/Marshal.cs:293`) делает из wall-clock `DateTime` объект `Date`, у которого **UTC-поля** равны времени алгоритма. Это осознанное решение (docs/06-bridge.md, таблица «Python → TypeScript»), но следствие для пользователя в Москве:

```
TZ=Europe/Moscow, бар 2013-10-07 09:31 (Нью-Йорк):
  this.time.toString()   = "Mon Oct 07 2013 13:31:00 GMT+0400 (Moscow Standard Time)"
  this.time.getHours()   = 13        ← ожидают 9
  this.time.getUTCHours()= 9
  new Date(2013, 9, 8, 9, 30)        → попадает в движок как 05:30 (isOpen → false)
```

(вывод моего зонда, `tests/strategies/fixtures/DatesWorkbench.ts` показывает то же под `America/New_York`).

Любая стратегия с `getHours()`, `getDay()`, `getDate()`, `toLocaleString()` или `console.log(this.time)` даёт сдвинутые на смещение хоста значения: «торговать после 10:00», «не торговать в пятницу», «закрыться в 15:55» — всё смещается на +3/+4 часа, день недели может перескочить. Симптом идеально описывается как «бред на бэктестах», а в CI (UTC) всё зелёное.

Что в репозитории про это сказано: `README.md:62` объясняет только **конструирование** дат (`Date.UTC(...)`), про **чтение** (`getUTC*`) в README ни слова; это есть лишь в `docs/06-bridge.md`. В шаблоне `lib/cli/templates/main.ts` и примерах подсказок нет (примеры используют `toISOString()`, что корректно, но неочевидно почему).

Рекомендации (по убыванию эффекта):
- Раздел в README «Чтение времени»: `getUTC*`/`toISOString()`, никогда `getHours()`/`toString()`; комментарий в шаблоне `main.ts`.
- Рассмотреть выдачу не голого `Date`, а подкласса (`LeanDate extends Date`) с `toString()`/`toLocale*()`, печатающими wall-clock, и с локальными геттерами, равными UTC-геттерам. Это убирает класс ошибок целиком; цена — `instanceof Date` остаётся истинным, но `getTimezoneOffset()` станет нулевым, что надо задокументировать.
- Как минимум: `--verbose`-предупреждение, если `process.env.TZ`/`Intl` хоста не UTC, с одной строкой о семантике.

## 2. [Высокая] Предупреждения загрузчика и лог движка не доходят до консоли

`lib/cli/commands/backtest.mjs:95` (и `live.mjs:227`):

```js
if (options.verbose || level === 'ERROR' || level === 'Trace' || level === 'Debug') ...
```

Но уровни, которые реально приходят: из C# `NodeLogHandler` — `error`/`debug`/`trace`/`report` (строчные); из JS-загрузчика — `'Error'` (`lib/engine/algorithm-loader.mjs:60,63`). Ни один не совпадает. Без `--verbose` на консоль не попадает **ничего** из `onLog`, только пакеты `Debug`/`HandledError`/`RuntimeError`.

Проверено: стратегия с полем `private sma!: SimpleMovingAverage` — предупреждение «the field 'sma' of Repro hides the QCAlgorithm method sma()» есть только в `backtests/<ts>/log.txt`, stdout/stderr пусты. При этом `docs/06-bridge.md:105` утверждает: «the loader also warns on the console when the class is instantiated».

Почему это про «бред»: поле класса, совпадающее по имени со свойством `QCAlgorithm` (`private time = ...`, `private portfolio = ...`, `private securities = new Map()`, `private settings = {...}`), молча подменяет значение движка; единственный сигнал — эта строка, и она невидима. То же касается `Log.Error` движка.

Исправление: сравнивать уровень без учёта регистра (`/^error$/i` → stderr, `/^(trace|debug)$/i` → только с `--verbose`), и решить, должны ли `error`-строки движка печататься по умолчанию (lean-cli печатает весь лог контейнера).

## 3. [Средняя] Входные данные пользователя: часовые пояса и скорректированные цены

Движок ест только LEAN-формат, а сюда данные попадают через `data import`/`data download` (JS) — вот где чужие данные превращаются в «не те».

- `lib/data/import.mjs:876`: время без смещения трактуется как wall-clock **data time zone символа** (для US equities — Нью-Йорк). CSV с московским временем, экспорт из терминала с локальным временем, «2024-01-02 10:00» → бар ложится на 10:00 NY. Документировано (`--timezone`), но дефолт молчаливый: стоит печатать в итоговой строке импорта, в каком поясе были прочитаны времена.
- `import.mjs:762`: запасной путь через `Date.parse` (для форматов, не попавших под регулярки) затем перечитывается локальными геттерами — корректно, но результат зависит от парсера V8 (например, «Jan 2 2024 10:00» парсится, «2-Jan-2024» — не везде). Лучше падать с сообщением, чем угадывать.
- Шаблон `dd-MM-yyyy` с дефисом трактуется как день-первый (регулярка `(\d{1,2})([./-])(\d{1,2})\2(\d{4})`, только `/` даёт месяц-первый). «01-02-2024» для американского экспорта = 2 января, здесь = 1 февраля. Стоит либо требовать `--time-format` для `-`, либо документировать.
- `Adj Close` игнорируется намеренно (ADR-19); но никаких factor-файлов импорт не создаёт. Если пользователь импортировал **скорректированные** цены (Yahoo daily — split-adjusted), а рядом лежит LEAN-овский factor-файл того же тикера (например из `sample-data` или другого источника), цены скорректируются дважды. `examples/paper-yahoo-finance/modules/yahoo.data.ts` берёт `quote.close` (split-adjusted) без предупреждения. Нужна строка в README примера и в `data import`: «цены должны быть сырыми».
- `yahoo.data.ts:46`: для дневных баров смещение пояса берётся в момент 09:30, а не в полночь; в день перевода часов (переход в 02:00) полночь и 09:30 имеют разные смещения, и бар уезжает на предыдущие сутки. Для US equities это воскресенье (баров нет), для форекса на `Europe/London`/UTC-площадках может проявиться. Исправление: `zonedTimeToUtc(Math.floor(local / DAY) * DAY, chart.timeZone)` вместо вычитания того же смещения.

## 4. [Средняя] Латентная ошибка моста: хендл энумератора может совпасть с хендлом коллекции

`lean/Lean.Node/Bridge/Interop.cs:340` регистрирует `enumerable.GetEnumerator()` в `ObjectRegistry.Add`, который дедуплицирует по ссылке (`ObjectRegistry.cs:26-43`). Для LINQ-итераторов (`Select`/`Where`/`OfType`/...) и `yield`-методов .NET `GetEnumerator()` **возвращает сам объект** при первом вызове в том же потоке, поэтому энумератор получил бы тот же хендл, что и коллекция. После обхода JS делает `interop.Release(enumerator)` (`lib/bridge/index.mjs:910`) → хендл коллекции освобождён и уходит в `Free`; следующий `Add` выдаст его другому объекту, а живой прокси коллекции начнёт молча указывать на чужой объект (или второй `for..of` упадёт на «Invalid or released object handle»). `openIterators` тоже заведён под тем же ключом.

Почему сейчас не стреляет: LEAN оборачивает проверенные мной публичные `IEnumerable<T>` в `Memoize()` (`GetOrderTickets`, `Cash.SecuritySymbols`, все `History(...)`), и мои зонды получили разные хендлы. Но любой член, возвращающий голый LINQ-итератор (`FactorFile.GetFileFormat`, `MapFile.ToCsvLines`, `MultiPeriodField.GetPeriodNames`, `DataQueueHandlerSubscriptionManager.GetSubscribedSymbols`, собственные C#-классы пользователя) попадёт под это. Исправление на одну строку: в `GetEnumerator` заворачивать энумератор в собственный holder-объект (или не дедуплицировать, если `ReferenceEquals(enumerator, enumerable)`), а в `Release` со стороны итератора освобождать только holder.

## 5. [Средняя] Реестр JS-коллбэков никогда не сжимается

`lib/bridge/index.mjs:59-69`: каждая функция, переданная как делегат или обработчик события, получает id в массиве `callbacks` навсегда. Стратегия, которая в цикле или на каждом дне вызывает `this.schedule.on(..., () => ...)`, `consolidator.dataConsolidated.add(...)` при пересборе вселенной, `this.consolidate(symbol, period, bar => ...)` для каждого нового символа — копит замыкания; замыкания держат прокси, прокси держат managed-хендлы, sweep их не отпускает. На длинном бэктесте с universe selection это рост памяти, не «бред», но стоит задокументировать или освобождать: со стороны C# `JsFunction` знает id — финализатор/`Dispose` мог бы звать `Host.releaseCallback(id)`.

## 6. [Средняя] Неочевидности резолвера перегрузок (задокументированы, но бьют по JS-пользователям)

- Число в параметр `TimeSpan` — **миллисекунды** (`Marshal.cs:597`, score 2): `timeRules.every(5)` — каждые 5 мс; `consolidate(symbol, 15, fn)` возьмёт `Resolution` с неопределённым значением 15. TypeScript ругается, JavaScript и Python-порты — нет.
- Перегрузка с заполненными умолчаниями обгоняет точную по арности (`MemberResolver.cs:768`): `new ArnaudLegouxMovingAverage('x', 9)` биндится к 4-параметрической. Безвредно пока короткие перегрузки LEAN делегируют с теми же умолчаниями (матрица `tests/bridge/overload-bindings.json` это фиксирует), но это инвариант LEAN, а не правило.
- Строка вместо `Symbol` без подписки → `Symbol.Create(s, Equity, USA)` (`Marshal.cs`, ветка `target == typeof(Symbol)`): `this.history('BTCUSD', 10)` до `addCrypto` тихо станет запросом по американской акции BTCUSD и вернёт пусто. Так же ведёт себя Python-LEAN, но сообщение в лог не помешало бы.

## 7. [Низкая] Отчёт (`lib/report/report.mjs`)

- `kpis()` пересчитывает CAGR по календарным годам из точек equity (`report.mjs:229`), а не берёт `totalPerformance.portfolioStatistics.compoundingAnnualReturn`, который есть в результате; значение в отчёте может расходиться с `STATISTICS:: Compounding Annual Return` консоли. Остальные KPI берутся из результата.
- Месячная доходность первого месяца считается от первой точки equity, а не от стартового капитала (тот же подход в LEAN Report, упоминаю как замечание).
- `PortfolioLooper` не портирован (аллокация/плечо берутся из серий движка) — задокументировано в docs/13.

## 8. [Низкая] Мелочи

- `docs/06-bridge.md:105` («warns on the console») не соответствует коду — см. п. 2.
- `lib/data/import.mjs`, `calendarNumber`: целое из 8 цифр с годом 1900–2100 читается как `yyyyMMdd`. Unix-секунды в этом диапазоне — август 1970-го, конфликт не практический, но стоит упомянуть в справке `--time-format`.
- `ObjectRegistry.Count`-бюджет шага (25 000 хендлов) и шаг по дням — корректны; `NodeBacktestSynchronizer` не трогает данные (null-слайс не доходит до алгоритма).
- Известное ограничение (docs/06): экземпляр JS-подкласса managed-типа никогда не освобождается (цикл через два GC). Для custom data, создаваемого в `reader()`, это по паре объектов на строку — память на годовых минутных данных.

## Что проверено и вопросов не вызвало

- Патчи LEAN: все хунки под `IsBrowser()` кроме трёх заявленных; `SynchronousProducerEnumerator` повторяет фильтрацию и price scaling воркера; `AlgorithmManager.RunAsync` пропускает только null-слайсы; тотальный порядок подписок в `SubscriptionCollection` — корректное улучшение детерминизма.
- `BacktestRuntime`/`LiveRuntime`: гейт, `deferred`, фатальные ошибки — логика замкнута, «зависания» обрабатываются сторожем хоста.
- `Marshal`: `double`→`decimal` через каст (15 значащих), NaN/Infinity не биндятся, `DateTime.Kind=Utc` переносится тегом и возвращается тем же; `Date`→`DateTime` читается по UTC-полям независимо от TZ (проверено под Москвой и подтверждено `tests/cli/environment.test.mjs`, который гоняет бэктест под Chatham/Kolkata/Berlin и требует идентичных артефактов).
- `DataCodec`: времена пушей/истории — UTC-мс → время биржи, для записи файлов — data TZ; невалидные точки отбрасываются с логом.
- `data import`: DST обрабатывается итеративно (`zonedTimeToUtc`), дедуп баров по времени, политика `Overwrite` только на первую запись файла за job.
- Оптимизатор: порт Grid/Euler с округлением к десятичным знакам шага, `Target`/`Constraint` нормализуют `%`/`$`.
- Live: `JsBrokerage` аккуратно дедуплицирует повторные fill-отчёты, кумулятивные количества, реконсиляцию; `SyncBridge`/`sync-http` корректно обрабатывают смерть воркера.
- CLI: `lean.json` мержится правильно, engine-owned ключи не переопределяются, `config` пишется рядом с результатом.

## Рекомендуемый порядок исправлений

1. Консольный фильтр уровней (п. 2) — одна строка, убирает класс «тихих» проблем.
2. README/шаблон про чтение времени (п. 1) и решение про `LeanDate`.
3. Предупреждения в `data import`/`download` про пояс и сырые цены (п. 3), фикс DST в примере Yahoo.
4. Holder для энумератора (п. 4) и освобождение коллбэков (п. 5).

## Как воспроизвести мои проверки

```bash
# сборка (см. docs/01-environment.md)
node scripts/apply-patches.mjs
cd lean/Lean.Node && dotnet publish -c Release -p:RunAOTCompilation=false   # интерпретатор, ~3 мин
cd lean/Lean.Node && dotnet publish -c Release -p:RunAOTCompilation=true    # AOT, ~10 мин на 4 ядрах

# эталон LEAN на собранном рантайме
QUANTLEAN_RUNTIME=<AppBundle> QC_REGRESSION=BasicTemplateAlgorithm,BasicTemplateDailyAlgorithm npx vitest run tests/regression/csharp.test.mjs

# зонд времени: в onData стратегии
this.debug(`${this.time.toString()} getHours=${this.time.getHours()} getUTCHours=${this.time.getUTCHours()}`);
# запуск: TZ=Europe/Moscow quantlean backtest <Project>
```

---

## Исправлено в этой ветке (после ревью)

| Находка | Изменение | Проверка |
|---|---|---|
| п. 2, фильтр уровней консоли | `lib/cli/commands/backtest.mjs`, `live.mjs`: уровень сравнивается без учёта регистра; `error` (движок) и `Error` (загрузчик) идут в stderr без `--verbose`, `trace`/`debug` только с ним | предупреждение «the field 'sma' … hides the QCAlgorithm method sma()» теперь на stderr; `tests/cli/cli.test.mjs` (15), `tests/strategies` round 113 |
| п. 4, хендл энумератора | `lean/Lean.Node/Bridge/Interop.cs`: энумератор регистрируется за собственным `EnumeratorHolder`, `EnumeratorNext`/`EnumeratorDispose` разворачивают его | репродукция `new MapFile('spy', []).toCsvLines()` дважды: до — `Invalid or released object handle 7`, после — ок; новая проверка в `tests/bridge/fixtures/InteropEdgesAlgorithm.ts` + `bridge.test.mjs` |
| п. 1, чтение времени | `README.md` (абзац про `getUTC*`/`toISOString()` и сдвиг локальных геттеров), комментарий в шаблоне `lib/cli/templates/main.ts` | `tests/cli/cli.test.mjs` (шаблон) |
| п. 3, пояс импорта | `lib/cli/commands/data.mjs`: строка в итоге импорта, в каком поясе прочитаны времена без смещения; справка про `dd-MM-yyyy`/`MM/dd/yyyy` | `tests/cli/import.test.mjs` (25) |
| п. 3, Yahoo | `examples/paper-yahoo-finance/modules/yahoo.data.ts`: полночь сессии через `zonedTimeToUtc` (смещение полуночи, а не 09:30); примечание о split-adjusted дневных ценах | — (пример, сеть) |
| п. 7, CAGR отчёта | `lib/report/report.mjs`: берётся `portfolioStatistics.compoundingAnnualReturn`, кривая equity — только запасной путь | `tests/cli/report-math.test.mjs` |
| docs | `docs/06-bridge.md`: абзац про holder энумератора | — |

Не трогал (нужно решение владельца): реестр коллбэков (п. 5), число→`TimeSpan` в миллисекундах и порядок перегрузок (п. 6), `LeanDate` вместо голого `Date` (п. 1, вариант с переопределёнными геттерами), поведение `Symbol.Create` для строки без подписки. Рантайм `runtime/` для npm-пакета пересобирается в CI (`npm run build:runtime`); исправление моста требует этой пересборки.
