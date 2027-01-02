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

---

# Ревью 2 (2027-01-01, round 114): полное прочтение, сборка wasm, два исправления

Повторный заход по той же гипотезе («бред на бэктестах»), уже с правками предыдущего ревью в ветке. Что сделано в этом заходе:

- Рантайм собран заново здесь (интерпретатор, .NET SDK 10.0.405 + `wasm-tools`, `lean/upstream` @ `b07eecfc` с патчем); эталон `BasicTemplateAlgorithm` из репозитория LEAN сходится со статистикой C# до знака.
- Прочитано целиком: весь `lean-browser.patch` (2047 строк), `Bridge/*` (Marshal, Interop, MemberResolver, JsSubclass, GenericInference, ObjectRegistry, JsFunction, TypeRegistry, Runtime, Exports, Host), `Providers/*`, `Live/*` (LiveRuntime, NodeLiveSynchronizer, NodeDataQueueHandler, NodeAggregationManager, MixedInputBarConsolidator, JsBrokerage, LiveSnapshots/DataCodec, NodeBrokerageTransactionHandler, обработчики сообщений и команд), `AlgorithmJsWrapper`, `JsBases`; на JS: `lib/bridge`, `lib/engine`, `lib/loader`, `lib/live` (driver, broker-adapter, transport, transport-worker, sync-bridge, brokerage, data-provider, zip, history), `lib/cli` (все команды), `lib/data`, `lib/report`, `lib/optimizer`, шаблоны, типы `types/live.d.ts`, документация 06/09/10.
- Зонд-стратегия на TypeScript под `TZ=Europe/Moscow` на данных `sample-data` (SPY minute 2013-10-07..11): цены баров, EMA, fills, scheduled events, индексаторы (`data.bars[symbol]`, `portfolio[symbol]`, `securities['SPY']`), деструктуризация словарей, история, параметры, время. Все числа совпадают с LEAN; «бреда» движок не производит.

## Вердикт

Подтверждён: расчёты верны, патч LEAN условен и минимален, синхронизатор шагов не трогает поток данных, маршалинг чисел/дат корректен, результаты совпадают с эталоном. Оставшиеся источники «не тех данных» находятся на стыке JS ↔ движок, и два из них исправлены в этом раунде; остальные задокументированы.

## Исправлено

| # | Находка | Где | Проверка |
|---|---|---|---|
| 1 | **Равные `Symbol` были разными прокси.** `QCSymbol.create('SPY', …) === this.spy` → `false`, `new Map([[this.spy, x]]).get(created)` → `undefined`, `Set.has` → `false`, без единой строки в логе. LEAN создаёт равные экземпляры `Symbol` во многих местах (строки вселенной, история, `Symbol.Create`, переподписка после переименования), и стратегия на TypeScript сравнивает их через `===` и кладёт в `Map`; пример `backtest-framework` обходил это ключами-строками. | `lean/Lean.Node/Bridge/ObjectRegistry.cs`: хендл интернируется по `(SecurityIdentifier, Value)`; экземпляр с другим тикером (переименование) остаётся отдельным прокси, так что `bar.symbol.value` по-прежнему читает новый тикер с дня события | зонд: `created===spy true … map.get(created) 1`; `tests/bridge/fixtures/InteropEdgesAlgorithm.ts` + `bridge.test.mjs` (4 новые строки); `strategies.test.mjs` (symbol change NWSA→FOXA, universe*, data access), `typescript.test.mjs` (CoarseFundamentalTop3, OptionRename, CoarseFine, AddRemoveSecurity, HistoryWithDifferentDataMappingMode) — зелёные |
| 2 | **Fill-репорт брокера без цены ставился в портфель по 0.** `emitOrderEvent({status:'Filled', fillQuantity: q})` без `fillPrice` (или кумулятивный репорт без `averageFillPrice`) доходил до `SecurityPortfolioModel.ProcessFill` с `FillPrice = 0`: позиция на книгах «бесплатно», кэш не списан, equity и вся статистика дальше — неверны, деплой идёт дальше. Для реальных денег это худший вид ошибки: тихий и накапливающийся. | `lean/Lean.Node/Live/JsBrokerage.cs` `ParseOrderEvent`: fill с `fillQuantity ≠ 0` и `fillPrice ≤ 0` берёт текущую цену бумаги (как уже делал `CatchUp` для снимков без цены), пишет `Log.Error` и `Warning MissingFillPrice` стратегии; если цена неизвестна вовсе — репорт отбрасывается по имени поля, как искажённый | `tests/live/chaos.test.mjs` «round 114: a fill report without a price…» (тег `fill-no-price` в `chaos.brokerage.ts`); соседние сценарии `dark-fill-market`, `bad-report`, `timeout-place` — зелёные |
| 3 | **Регрессия консольного фильтра прошлого раунда.** Исправление п. 2 первого ревью сравнивало уровень без учёта регистра и печатало без `--verbose` только ошибки; до него строки хоста с уровнем `Trace` (лог брокера `this.log('connected to …')`, транспорт, live-драйвер, kill switch) печатались всегда, а движковые `trace` (поток LEAN) — нет. После исправления `quantlean live deploy` без `--verbose` молчал о подключении к бирже и о kill switch; `tests/live/brokerage.test.mjs` (`--testnet … connected to https://testnet…`) падал. Два написания уровня — две разные вещи, и фильтр теперь различает их: `error`/`Error` → stderr всегда, `Trace`/`Debug` (хост) → stdout всегда, `trace`/`debug` (движок) → только с `--verbose`. В `data.mjs` движковый `error` не доходил до stderr (сравнение с `'ERROR'`/`'Error'`). То же исправление для `backtest.mjs`/`live.mjs` параллельно вошло в `main` (#57, #55); при слиянии оставлена версия `main`, от этой ветки остаётся `data.mjs`. | `lib/cli/commands/data.mjs` (фильтр `backtest.mjs`/`live.mjs` — из `main`) | `tests/live/brokerage.test.mjs` (8/8), `tests/cli/cli.test.mjs` (15/15) |
| 4 | Документация: идентичность прокси и интернирование `Symbol`, `in`-оператор и `Object.keys` на словарях движка (всегда пусто/false — спрашивать `containsKey`/`get`), поля класса с именами членов `QCAlgorithm` | `README.md` (абзац после конвенций о датах), `docs/06-bridge.md`, `docs/10-brokerage.md` | — |

## Что проверено дополнительно и вопросов не вызвало

- **Патч LEAN.** Все хунки под `IsBrowser()` кроме трёх заявленных (тотальный порядок `SubscriptionCollection`, атомарная запись `FileHandler`/`RemoteFileSubscriptionStreamReader`, `_delivered` у REST-ридера); `SynchronousProducerEnumerator` повторяет фильтрацию и масштабирование цены воркера; `RunAsync` пропускает только null-слайсы; `LiveTradingRealTimeHandler.SetTime` в браузере стреляет события как бэктест.
- **Жизненный цикл хендлов.** `wrap()` возвращает существующий прокси по хендлу; `track()` перезаписывает WeakRef только при смене типа (эмитированный подкласс — через `instanceof`), утечки/«чужого объекта» не нашёл; энумераторы за holder-объектом (исправление прошлого раунда) подтверждено кодом.
- **Маршалинг.** `double→decimal` каст (15 значащих), `0.1+0.2` → `0.3m`; NaN/∞ не биндятся; `Date` ↔ `DateTime` по UTC-полям (зонд под Москвой: `this.time` 09:31 → `toISOString` 09:31Z); `Enum` → число; `Int32Array` из хука — числа, не хендлы.
- **Резолвер перегрузок.** Скоринг и тай-брейки те же, что в `overload-bindings.json`; матрица зелёная.
- **Live.** `LiveRuntime.Step` (гейт → команды → Tick → custom data → дедлайны → результаты), `NodeLiveSynchronizer` (пульс раз в секунду, null-слайс при простое, безусловная эмиссия после time pulse), `NodeBrokerageTransactionHandler` (синхронная обработка, часы `LiveClock`), `NodeLiveSetupHandler` (`MarketOrderFillTimeout = 0`), `MixedInputBarConsolidator` (бар ≥ периода на минутный поток отбрасывается; дневной бар через `SetStrictEndTimes`), `DataCodec` (невалидные точки отбрасываются по имени поля). `JsBrokerage`: дедуп по `tradeId`, кумулятивные количества, реконсиляция после реконнекта, кэш-синк без блокировки, kill switch (warm/cold, frozen-thread grace) — логика замкнута, сценарии chaos-сьюта покрывают её.
- **Полные live-сьюты** (`chaos` 50, `brokerage` 8) прогнаны на пересобранном рантайме: одно падение — регрессия фильтра (п. 3, исправлено), второе — «движок умирает при замороженном потоке брокера» не воспроизвелось поодиночке (заморозка на 1.5 с против аборта на 3 с при двух параллельных сьютах на 4 ядрах: поток не успел замёрзнуть и сам исполнил kill switch); таймингово чувствительный тест, не дефект.
- **CLI/loader/data.** Конфиг мержится верно (engine-owned ключи не переопределяются), `--brokerage` по умолчанию Paper, `--testnet` с баннером, настройки брокера в detached-процесс через env, а не argv; `data import` печатает, в каком поясе прочитаны времена; `data download` с манифестом и ретраями.

## Оставлено (нужно решение владельца)

- **Реестр JS-коллбэков не сжимается** (`lib/bridge/index.mjs` `callbacks`): функция, переданная делегатом/обработчиком, живёт до конца процесса. Дедуп по идентичности функции есть, так что методы и bound-обработчики не копятся; копятся только новые замыкания (`consolidate(symbol, …, bar => …)` на каждый новый символ вселенной, `schedule.on(…, () => …)` в цикле). На недельном live-деплое с ротацией вселенной — медленный рост памяти, не ошибка данных. Исправление требует финализатора на `JsFunction` или явного `dispose` у делегата.
- **Число → `TimeSpan` как миллисекунды** (`Marshal.TryConvertNumber`, score 2): `timeRules.every(5)` в JavaScript — каждые 5 мс. TypeScript это не пропускает (`TimeSpan` в сигнатуре), корпус портов использует `TimeSpan.fromX`; менять конвенцию без нужды не стал.
- **`symbol in data.bars`** нельзя сделать истинным: ловушка `has` у Proxy не получает receiver, а корневой прототип общий для всех прокси. Задокументировано: `containsKey`/`get`.
- **Ключи `Map`/`Set` после переименования тикера**: старый и новый `Symbol` — разные прокси по замыслу (разный `value`); стратегия, хранящая символы в `Map`, после rename не найдёт запись по новому экземпляру. `equals()` по-прежнему `true`.
- **Поле класса без инициализатора** (`private sma!: SimpleMovingAverage`) по семантике TS `useDefineForClassFields` затеняет одноимённый метод движка; загрузчик пишет об этом на stderr и в лог, бэктест падает громко (`this.sma is not a function`). Можно было бы срезать такие поля в `transpile.mjs`, но это расходится с tsc; оставил предупреждение.

## Как воспроизвести

```bash
node scripts/apply-patches.mjs
cd lean/Lean.Node && dotnet publish -c Release -p:RunAOTCompilation=false
# зонд
mkdir /tmp/ws && cd /tmp/ws && node <repo>/bin/quantlean.mjs init && node <repo>/bin/quantlean.mjs create-project Probe
# … main.ts с проверками из раздела выше; TZ=Europe/Moscow node <repo>/bin/quantlean.mjs backtest Probe
npx vitest run tests/bridge/bridge.test.mjs -t "Interop at its edges"
npx vitest run tests/live/chaos.test.mjs -t "fill report without a price"
```

# Ревью 3 (2027-01-02, round 115): тесты после слияния #56

PR #56 был слит; CI слияния (`dc1d981`) упал в трёх джобах (`bridge`, `regression-typescript-1`, `equivalence-1`), локальный прогон всех сьютов на interpreter-сборке — в шести стратегиях-верстаках. Разобрано до причин; две из них — дефекты, один — свойство сборки.

| # | Находка | Где | Проверка |
|---|---|---|---|
| 1 | **Конструктор создавал второй прокси на интернированный хендл.** После интернирования `Symbol` (ревью 2, п. 1) `new QCSymbol(sid, 'SPY')` получал от `Interop.Construct` хендл уже существующего символа, но JS всегда делал новый прокси и записывал его в `live` поверх первого. Первый прокси осиротел: `===` с ним снова `false`, а когда второй умирал, sweep освобождал хендл под первым — `Invalid or released object handle 8` в синхронизаторе, и отбор вселенной в `AllShortableSymbolsCoarseSelectionRegressionAlgorithm` (его shortable-провайдер строит `new Symbol(SecurityIdentifier.generateEquity(...), ticker)` на каждую строку) переставал выполняться — это и было падение CI. | `lib/bridge/index.mjs` (`Managed`): конструктор возвращает живой прокси хендла, если он есть | `tests/bridge` (`constructed symbol === subscribed symbol: true`, первый прокси читается после), `typescript.test.mjs -t AllShortable` (на `main` без фикса падает с той же ошибкой, с фиксом зелёный), `ProxyProtocolWorkbench`/`SymbolsWorkbench` — ожидания обновлены на идентичность |
| 2 | **Таймер, взведённый на первом шаге, срабатывал в конце прогона из двух шагов.** `BacktestStart` выполнялся в той фазе цикла событий Node, что возобновила загрузку (poll после чтения файла на interpreter-сборке), а пауза `setImmediate` после него попадала в фазу check той же итерации — до фазы таймеров. `setTimeout` стратегии (и тик планировщика .NET) ждали следующей итерации, то есть конца двухшагового прогона; шаг из таймерного хода (deferred) сдвигал свои таймеры за следующий шаг. На AOT-сборке CI тест проходил случайно (другая фаза возобновления). Теперь перед первым шагом (и после таймерного хода deferred) — таймерный ход и затем immediate: каждый шаг идёт в фазе check, каждая граница шагов проходит фазу таймеров. | `lib/engine/job.mjs` `runBacktestLoop` | `StepTimersWorkbench` (новый: 5 дней, таймер на каждый день срабатывает в 16:00 своего дня), `AsyncMisuseWorkbench`, `long run workbench` — зелёные |
| 3 | **Interpreter-сборка печатала ключи ресурсов вместо текстов исключений** (`Arg_InvalidCastException` вместо `Specified cast is not valid.`): wasm SDK по умолчанию ставит `UseSystemResourceKeys=true`, в csproj он был выключен только для AOT. Тексты доходят до `catch` стратегии, в лог ошибок ордеров и на консоль. | `lean/Lean.Node/Lean.Node.csproj`: свойство выключено для любой сборки | пересборка interpreter-рантайма, `ModelSweepWorkbench`, `OrderTicketWorkbench` |

Не дефекты: порог пропускной способности `HistoryEveryBarWorkbench` (1486 против 1500 бар/с при четырёх параллельных сьютах на четырёх ядрах; в одиночку проходит, AOT-сборка в разы быстрее). `cli` (129), `bridge` (47), `live` (155) на слитом дереве — зелёные.


---
---

# Ревью 4 (2027-01-01, round 115): полное чтение, пересборка wasm, исправления в мосте

Четвёртый заход по той же гипотезе (параллельно с ревью 3, до его слияния: исправления 3 и 4 ниже совпали с ним и при слиянии оставлены в его редакции) («на бэктестах показывает бред»), с установкой пользователя: решение должно зарабатывать деньги, неверная математика на стыке чинится в мосте, не документируется.

## Что сделано

- Чистый контейнер: установлен .NET SDK 10.0.405 + `wasm-tools`, склонирован `lean/upstream` @ `b07eecfc`, наложен `lean-browser.patch`, собран интерпретаторный рантайм (`dotnet publish -c Release -p:RunAOTCompilation=false`, 1 мин 40 с). Шаблонный проект `quantlean init && create-project && backtest` даёт статистику LEAN для `BasicTemplateAlgorithm` до знака (Sharpe 8.854, CAR 271.453%, Net Profit 1.692%).
- Прочитано целиком, без опоры на два предыдущих ревью: `lean-browser.patch` (все 39 файлов), `Bridge/*` (Marshal, Interop, MemberResolver, JsSubclass, GenericInference, ObjectRegistry, TypeRegistry, JsFunction, Runtime, Exports, Host, ApiManifest — начало), `Providers/*`, `Live/*` (LiveRuntime, NodeLiveSynchronizer, MixedInputBarConsolidator, NodeDataQueueHandler, NodeAggregationManager, LiveClock, NodeLiveRealTimeHandler, NodeBrokerageTransactionHandler, NodeBrokerageMessageHandler, NodeCommandHandler, NodeLiveDataFeed, NodeLiveSetupHandler, NodeEngine, NodeLiveResultHandler, JsBrokerage 1024 строки, LiveSnapshots/DataCodec), `Api/JsBases.cs`, `Wrappers/AlgorithmJsWrapper.cs`, `Tooling/DataTools.cs`; JS: `lib/bridge`, `lib/engine`, `lib/loader`, `lib/live` (driver, broker-adapter, transport, transport-worker, sync-bridge, brokerage, data-provider, history, zip), `lib/cli` (все команды, args, workspace, engine-config, brokerage-modules), `lib/data` (import, download, generate), `lib/report`, `lib/optimizer`, шаблоны, примеры, `scripts/build-sample-data.mjs`; upstream сверен там, где патч его копирует (`ScheduleEnumerator` ↔ `SynchronousProducerEnumerator`, `AlgorithmManager.Stream`, `Symbol.ToString`/`SymbolCache.GetTicker`, `Resolution.ToTimeSpan`, перегрузки `Consolidate`, дефолты `Launcher/config.json` и `AlgorithmSettings`).
- Зонд-стратегия на TypeScript под `TZ=Europe/Moscow` на `sample-data` (SPY minute): цены и ToString баров, `security.price`, `this.time`/`utcTime`/`bar.time`/`bar.endTime`, индексаторы (`data.bars[spy]`, `data[spy]`, `portfolio[spy]`, `securities['SPY']`, `window[0]`), деструктуризация словаря, интернирование `Symbol` (`Map.get(QCSymbol.create(...))`), `history` по периодам и по `TimeSpan`, `marketOrder(10.7)` (округление до лота), `limitOrder` и поля тикета, fills и комиссии в `onOrderEvent`, `setHoldings(0.25)`, `getParameter` с полями-инициализаторами (`config.json` → 20 и 0.25), округление `decimal` (`0.1+0.2` → 0.3, `1/3` → 15 значащих), `valueOf` индикаторов в арифметике и `Math.max`, кастомный индикатор (`computeNextValue`), консолидатор на 15 минут (132 бара за 5 дней), scheduled event в 10:00 (UTC-геттеры верны, локальные сдвинуты на +4), `onEndOfDay(symbol)`. Все числа совпадают с LEAN.

## Вердикт

Движок и маршалинг чисел верны: `decimal ↔ double` через каст (15 значащих), даты через UTC-поля, fills и статистика совпадают с эталоном. Найдены **две дыры резолвера перегрузок, которые молча давали неверные данные**, обе исправлены в мосте (пересборка рантайма обязательна):

## Исправлено

| # | Находка | Как проявлялось | Исправление | Проверка |
|---|---|---|---|---|
| 1 | **Голое число принималось за `TimeSpan` в миллисекундах** (`Marshal.TryConvertNumber`, score 2). Предыдущие ревью заметили и «оставили». | Зонд: `this.history(spy, 10.5)` → **0 баров** молча (запрос на 10,5 мс истории), `this.history(spy, 2.5, Resolution.Daily)` → 0 баров; `this.timeRules.every(5)` принято как «каждые 5 мс»: 12 000 вызовов обработчика на минутный бар, бэктест из 68 баров считался **273 секунды** (`Algorithm Id:(Probe) completed in 273.61 seconds ... 68 data points`). В live это 200 срабатываний в секунду. TypeScript такое не пропускает, JavaScript/`as any`/порт с Python — пропускает. | `lean/Lean.Node/Bridge/Marshal.cs`: ветка `TimeSpan` удалена, число больше не конвертируется в длительность. `MemberResolver.Describe` получил `NumberHints`: ошибка называет аргумент и исправление — `argument 1 (5) is a bare number where a TimeSpan is expected: pass a duration, TimeSpan.fromMinutes(...)` | зонд после пересборки: все три вызова падают с этим сообщением; `tests/bridge/overloads.test.mjs` — матрица пересчитана (`QC_UPDATE_BINDINGS=1`): изменились ровно 6 строк `IndicatorHistory(..., 10.5, ...)`, раньше привязывавшихся к `TimeSpan`, теперь `unbound`; `tests/bridge` 26/26 |
| 2 | **Число вне перечисления привязывалось к enum-параметру** (score 5). | `this.consolidate(spy, 15, fn)` → `(Resolution)15` → падало внутри LEAN с голым `Arg_ArgumentOutOfRangeException Arg_ParamName_Name, resolution` (ресурсные строки в wasm вырезаны), без имени аргумента и без намёка, что имелся в виду `TimeSpan.fromMinutes(15)`. | `Marshal.TryConvertNumber`: значение, не являющееся членом перечисления, не биндится (для `[Flags]` комбинации по-прежнему принимаются); `Describe` добавляет `argument 2 (15) is not a member of Resolution (Tick, Second, Minute, Hour, Daily)` | зонд; матрица перегрузок без изменений по этому пункту (в ней только определённые значения); `SetupSweepWorkbench` (`consolidate(count)` биндится к `decimal size`, как и раньше) |
| 3 | **Конструктор равного `Symbol` крал прокси интернированного хендла** (регрессия интернирования round 114, `lib/bridge/index.mjs`, конструктор `Managed`). | `new QCSymbol(sid, 'SPY')` (round trip через `SecurityIdentifier.parse`, любой `new` равного символа) получал от реестра хендл `this.spy`, но регистрировал под ним **второй** JS-объект (`track` перезаписывал `live`); с этого момента каждый `wrap()` — `bar.symbol`, `orderEvent.symbol`, `securities.get(x).symbol` — отдавал новый объект: `bar.symbol === this.spy` становилось `false`, `Map`/`Set` по символу промахивались, без единой строки в логе. Ровно то, что README обещает работающим. Поймано тестом `symbols workbench` (`tests/strategies`), который на `main` после #56 падает: `apiLookup=false:…`, `setSize=2`. | Конструктор возвращает уже живой прокси хендла (`return existing`), как делает `wrap()`; новый объект под занятый хендл не регистрируется | `tests/bridge/fixtures/InteropEdgesAlgorithm.ts` + `bridge.test.mjs`: 3 новые строки (`constructed symbol === subscribed symbol`, `created … after a construction`, `the security's symbol … after a construction`); `symbols workbench` — ожидания обновлены под интернирование (`setSize=1`, `mapKeys proxy:true/true`, `createdEqualsSubscribed true:true:true:true`) и зелёный |
| 4 | **Интерпретаторная сборка отдавала ключи ресурсов вместо текста исключений** (`Arg_InvalidCastException` вместо `Specified cast is not valid.`): csproj ставил `UseSystemResourceKeys=false` только для AOT. | Три теста `tests/strategies` (`order ticket`, `model sweep`, и классификатор `bridge/lean` по тексту) падают на любой пересборке «для разработки», а пользовательские логи с `--interpreter` нечитаемы (`Arg_ArgumentOutOfRangeException Arg_ParamName_Name`). | `lean/Lean.Node/Lean.Node.csproj`: `UseSystemResourceKeys=false` для всех сборок | `dotnet.boot.js` → `"System.Resources.UseSystemResourceKeys": false`; три теста зелёные |
| 5 | Документация | — | `docs/06-bridge.md` (уроки резолвера: два новых пункта вместо «noted, kept»), `README.md` (конвенция про длительности рядом с датами) | — |

## Прогоны на пересобранном рантайме (интерпретатор, с исправлениями)

| Сьют | Результат |
|---|---|
| `tests/bridge` (bridge, errors, http, overloads: матрица перегрузок пересчитана) | 34/34 |
| `tests/strategies/strategies.test.mjs` полностью (до исправлений 3 и 4) | 151/157; 6 падений разобраны: `symbols workbench` — регрессия интернирования (исправление 3), остальные — текст исключений интерпретаторной сборки (исправление 4); после исправлений все шесть зелёные |
| `tests/strategies` подмножество (symbol, universe, data access, indicator, setup sweep, long run, dates) после исправлений | 40/40 |
| `tests/regression/typescript.test.mjs`, порты с scheduling/консолидаторами/warm-up/history/индикаторами/framework/universe/custom data/symbols | 191 прошли, 1 пропущен (known failure) |
| `tests/regression/csharp.test.mjs` smoke | 19/19 |
| `tests/cli` (16 файлов) | 129 прошли, 1 пропущен |

## Проверено и вопросов не вызвало (сверх предыдущих ревью)

- **Патч LEAN против upstream**: `SynchronousProducerEnumerator` повторяет `ScheduleEnumerator` (фильтр `processDataPoint`, null при `endOnNullDataPoint`, `DisposeSafely` источника) без рабочего потока; `AlgorithmManager.Stream` трогает `timeSlice` только под `!= null`; `BaseDataExchange.PumpOnce` — тело цикла потока без изменений; `BacktestingResultHandler.Exit` дренирует очереди до копии лога (иначе последние строки `onEndOfAlgorithm` не попадали в `log.txt`); `ProcessSynchronousEvents` качает `DrainMessages(); Update()` с потока алгоритма; `LiveTradingRealTimeHandler.SetTime` в браузере стреляет события как бэктест; `SubscriptionCollection` — тотальный порядок (детерминизм, регрессии сходятся); `RestSubscriptionStreamReader` не диспозит общий клиент и отмечает неудачный запрос доставленным (иначе вечный цикл); дефолты `AlgorithmSettings` (`DailyPreciseEndTime = true`) и `Launcher/config.json` совпадают с `ENGINE_DEFAULTS`.
- **Маршалинг**: `(decimal)double` — 15 значащих, `NaN`/∞/`>7.92e28` не биндятся; `Int32` только целые в диапазоне; `DateTime` ↔ `Date` по UTC-полям (`Kind=Utc` едет тегом `[5, hi, lo]` и возвращается тем же видом, отрицательные миллисекунды собираются верно); `Enum` → число; `long` → double (потеря точности выше 2^53 только у `Ticks`); `Encode(object[])` для `out`-параметров; `Handled` для массива за `IEnumerable<T>`.
- **Резолвер**: `int` 7 < `decimal` 8 < `double` 9 (LEAN приводит double к decimal сам, `marketOrder(10.7)` округляется до лота брокером), defined enum 9; generic-инференс по подписке символа (`Action<TradeBar>` vs `Action<QuoteBar>`); `get(key)` → индексатор с дефолтом при `KeyNotFoundException`; `TryDefault` читает дефолты базового конструктора для эмитированных подклассов.
- **Жизненный цикл**: `ObjectRegistry` с интернированием `Symbol` по `(ID, Value)`; `EnumeratorHolder`; шаг по 2000 слайсов / 25 000 хендлов / смене дня; `collect()` между шагами; сторож хоста (loading window = `algorithm-creation-timeout`, шаг = `algorithm-manager-time-loop-maximum`).
- **Обвязка бэктеста**: `BacktestRuntime` (гейт, `deferred`, `Finish`), `NodeSetupHandler.AlgorithmFactory`, `NodeMessagingHandler` (урезанные пакеты; полный результат пишется обработчиком на диск), `runBacktestLoop` (deferred-таймаут, стоп после 5 шагов без прогресса после ошибки), `config` рядом с результатом, `STATISTICS::` из `<id>.json`.
- **Live**: `JsBrokerage` — кумулятивные отчёты (`fillPrice = (avg·cum − prevAvg·filledSoFar)/delta`, математика верна), дедуп по `tradeId`, реконсиляция с `_caughtUp`/`_creditedFills`/`SpendCredit`, `CatchUp` с рыночной ценой при отсутствии средней, `Accept` для закрытых ордеров; `MixedInputBarConsolidator` (тики и бары, целодневный бар через `SetStrictEndTimes`, бар шире периода отбрасывается); `NodeLiveSynchronizer` (пульс раз в секунду, слайс после time pulse всегда эмитится); `LiveClock`/ручные часы; `BrokerAdapter` (события применяются внутри шага, liveness транспорта, `lost`), `transport-worker` (ack-таймеры, snapshot-кеш с поколениями, реконсиляция с `placing`, kill switch), `sync-bridge` (мёртвый маркер до и после `compareExchange`), `driver` (deferred, runtime-error watch, команды через файлы), kill switch в `runEngineJob` только после `brokerage-connected`. Новых дефектов не найдено.
- **Данные**: `DataCodec` (раскладки 7/12/8, невалидные точки отбрасываются по имени поля; конструкторы `Tick` — правильный порядок bidSize/bidPrice/askSize/askPrice); `import.mjs` (wall clock → UTC через `zonedTimeToUtc` с итерацией DST, `calendarUtc` не позволяет «перекатить» 13-й месяц, `barTime end` → `time − period`, дедуп по времени, политика Overwrite на первый файл за job); `WriteData` → `LeanDataWriter` (масштаб ×10000 для equity — LEAN-овский); `download.mjs` (манифест чанков, null ≠ пусто); `sample-data` — копия `Data/` из репозитория LEAN без правок.
- **Отчёт/оптимизатор**: KPI берутся из `portfolioStatistics`, `rollingSharpe` с порогом на нулевой дисперсии, `monthlyReturns` от закрытия предыдущего месяца; Grid/Euler с округлением к шагу, `Target`/`Constraint` нормализуют `%`.
- **Примеры**: `backtest-*` используют `TimeSpan.fromX`, UTC-геттеры, `data.bars.get`; подводных мест не нашёл.

## Оставлено (нужно решение владельца)

- **`data.bars[symbol]`/`data[symbol]` для символа вне `SymbolCache`** (опционный контракт из цепочки, символ из `QCSymbol.create` до подписки): `Symbol.ToString()` даёт `"SPY R735QTJ8XC9X"`-форму, индексатор по строке её не находит, ловушка `lazyInstanceRoot` глотает `KeyNotFoundException` и отдаёт `undefined` — молча. `data.bars.get(symbol)` и `containsKey` работают всегда; README уже советует их, но индексатор стоит либо убрать для не-строк, либо предупредить.
- **Строка вместо `Symbol` без подписки** → `Symbol.Create(s, Equity, USA)`: `this.history('BTCUSD', 10)` до `addCrypto` — пустой ответ без строки в логе (Python-LEAN ведёт себя так же).
- **Реестр JS-коллбэков не сжимается** — из ревью 1, без изменений.
- **`long` → `double`**: `Ticks`/`Id` выше 2^53 теряют точность; на практике не встречается.

## Как воспроизвести

```bash
node scripts/apply-patches.mjs
cd lean/Lean.Node && dotnet publish -c Release -p:RunAOTCompilation=false
export QUANTLEAN_RUNTIME=$PWD/bin/Release/net10.0/browser-wasm/AppBundle
# до исправления: history(spy, 10.5) → 0 баров, timeRules.every(5) принят; после: "bare number where a TimeSpan is expected"
npx vitest run tests/bridge/overloads.test.mjs tests/bridge/bridge.test.mjs tests/bridge/errors.test.mjs
```

---

# Ревью 5 (2027-01-02, round 115): хост движка переведён на UTC — локальные геттеры `Date` больше не врут

Владелец отверг итог ревью 4 в части «проверь сам `getHours()` и часовые пояса»: дефект, который три ревью подряд документировали, должен быть починен, а не описан. Починен.

## Дефект

Мост несёт часы алгоритма в UTC-полях `Date`. На машине не в UTC локальные геттеры и локальный конструктор читают **другое время**: бар 09:31 Нью-Йорка под `TZ=Europe/Moscow` — `getHours()` = 13, `toString()` = `13:31 GMT+0400`, вечерние бары `getDay()` переезжают на следующий день, `new Date(2013, 9, 8, 9, 30)` приходит в движок как 05:30 (`isOpen` → `false`). Правило «торговать после 10:00» или «не торговать в пятницу», написанное так, как его пишут люди, молча ездит вместе с машиной. Измерено зондом (`Probe`, `TZ=Europe/Moscow`) **до**:

```
new Date(2013,9,8,9,30) local → engine isOpen? false ; utc variant isOpen? true
scheduled at 2013-10-07T10:00:00.000Z utcHours=10 localHours=14 day=1
```

## Исправление (ADR-31, `lib/engine/clock.mjs`)

Процесс, хостящий движок, ставит `process.env.TZ = 'UTC'` до создания воркера (`runEngineJob`) и до загрузки рантайма в `quantlean research`. Node применяет смену зоны к работающему процессу (сброс кеша дат и зоны ICU), созданные после этого воркеры её наследуют; сам воркер сменить зону не может — проверено экспериментом (`tz.mjs`/`tz2.mjs`: из главного потока → воркер видит `UTC`, из воркера → остаётся `Europe/Moscow`). Это ровно то, что делает lean-cli: LEAN бежит в контейнере на UTC. Имена папок результатов (локальное время, как в lean-cli) вычисляются до переключения. Отвергнуто: подкласс `Date` с переопределёнными геттерами (`Date`, созданный стратегией, им не является), чтение входящих `Date` по локальным полям (арифметика стратегии всё равно локальная), предупреждение в лог (ничего не меняет).

**После**, тот же зонд под `TZ=Europe/Moscow`:

```
Trace:: the engine runs on UTC (the machine's zone is Europe/Moscow): a Date's local and UTC fields both read the algorithm's clock
new Date(2013,9,8,9,30) local → engine isOpen? true ; utc variant isOpen? true
scheduled at 2013-10-07T10:00:00.000Z utcHours=10 localHours=10 day=1
```

## Тесты

- `tests/cli/environment.test.mjs`, новый тест: проект `Clock`, написанный «по-людски» (`getHours()`, `getDay()`, `toString()`, `new Date(2013, 9, 8, 9, 30)`, правило `getHours() >= 9`), прогоняется CLI под `Europe/Moscow`, `Pacific/Chatham` (+13:45) и `America/Los_Angeles`; в каждом ожидается `local 1/9:31 utc 1/9:31`, `toString Mon Oct 07 2013 09:31:00 GMT+0000`, `localCtor 2013-10-08T09:30:00.000Z isOpen=true`, `offset 0 zone UTC` и один ордер. Зелёный во всех трёх.
- `tests/strategies` `dates workbench`: фикстура и ожидания переписаны под UTC-хост (`offsetMinutes=0`, `localCtor …T00:00`, `local=1/15:0`, history по локальным датам 10:00..11:00); тест по-прежнему ставит процессу `TZ=America/New_York`, чтобы показать, что это не влияет. Зелёный.
- Существующая матрица `the results do not depend on the host time zone or locale` (Chatham/New York/Kolkata/Berlin/UTC, идентичные артефакты) — без изменений.

Документация: README (абзац о датах переписан), шаблон `main.ts`, `docs/06-bridge.md`, `docs/02-architecture-decisions.md` (ADR-31).

## Что осталось от «проверь сам»

- **`data import` без смещения в строках времени** читает их как wall clock data-зоны символа (Нью-Йорк для US equities). Файл, выгруженный в московском времени, ляжет со сдвигом; команда печатает, в какой зоне прочитаны времена, но не проверяет правдоподобие. Починить можно эвристикой (доля баров вне торговых часов биржи → предупреждение), для этого `SymbolInfo` должен отдавать торговые часы из `MarketHoursDatabase`; не сделано в этом раунде.
- **Скорректированные (split-adjusted) цены**, импортированные рядом с factor-файлом того же тикера, корректируются дважды: задокументировано в справке `data import` («prices are raw»), автоматически не распознаётся.

---

# Ревью 6 (2027-01-02, round 115): `data import` проверяет правдоподобие часового пояса

Остаток из ревью 5: файл, выгруженный в московском времени, импортировался как нью-йоркский wall clock и ложился со сдвигом на 8 часов — молча. Теперь команда это замечает и называет пояс, который ставит бары на место.

## Как устроено

- `SymbolInfo` (C#, `DataTools.cs`) отдаёт вместе с поясами сессии каждого дня недели из `MarketHoursDatabase`: сегменты pre-market/market/post-market в минутах биржевого дня со статусом, и `alwaysOpen`.
- `zonePlausibility` (`lib/data/import.mjs`) берёт первые 2000 записей символа и считает **долю объёма** (volume бара, quantity тика, bid+ask size; счёт баров, если размеров нет), попавшую в регулярную сессию при чтении wall clock в использованном поясе, и ту же долю при чтении в биржевом поясе, поясе данных, UTC и поясе машины (CLI читает его до перевода хоста на UTC, ADR-31).
- `zoneWarning` говорит, если в сессии меньше 60% объёма, или если кандидат кладёт туда ≥ 90%, а использованный пояс на 30 пунктов меньше (экспорт регулярных часов в UTC, прочитанный как Нью-Йорк: 38% против 100%). Называет кандидата с ≥ 75% (`pass --timezone Europe/Moscow`), иначе «check the times of the file». Не судит мгновения (Unix time, явные смещения), всегда открытые рынки (крипто), Hour/Daily.

## Почему объём, а не счёт баров

Первый вариант считал долю **баров** в регулярной сессии — и сломался на собственных файлах LEAN: минутный файл SPY содержит pre/post-market, в сессии 47% баров. Второй вариант — «доля баров в торговом дне (pre-market..post-market)» — сломался на реальной базе торговых часов: для US equities там день из 23 часов (00:00–20:00 и 21:00–24:00), сдвинутый файл попадал в него на 93%. Объём различает резко, измерено на реальных строках `20131008_trade.zip`:

| Чтение | Доля объёма в сессии |
|---|---|
| верное (NY как NY) | 87.9% |
| файл в московском времени как NY (+8 ч) | 0.2% |
| файл в UTC как NY (+4 ч) | 37.9% |
| сдвиг на 1 ч | 67.5% / 82.6% |

Сдвиг на час не ловится (порог 60%) — осознанно: ложное срабатывание на настоящем файле хуже.

## Тесты

- `tests/cli/import.test.mjs`, без движка: `sessionAt` (будни/выходные, EDT/EST), `zonePlausibility` (веса, кандидаты, лимит выборки, файл без размеров), `zoneWarning` (московский файл → `--timezone Europe/Moscow`; тот же файл на машине в Лос-Анджелесе → «check the times»; UTC-экспорт как NY → `--timezone UTC`; верные файлы, мгновения, Daily, always open, мало баров — молчание).
- Через CLI и движок: тот же минутный файл SPY, переписанный в московском времени, под `TZ=Europe/Moscow` даёт предупреждение «0% … read as Europe/Moscow, 88% does: pass --timezone Europe/Moscow»; с `--timezone Europe/Moscow` импорт байт-в-байт равен исходному zip и молчит; под `TZ=America/Los_Angeles` — «no other likely zone (UTC 38%, America/Los_Angeles 0%) … check the times of the file». Верный импорт (первый тест файла) предупреждения не получает. Весь `import.test.mjs`: 29/29; `data.test.mjs`: 9/9.

По дороге: в мультисимвольной ветке импорта `converted` не нёс `wallClock` и падал с «Cannot read properties of undefined» — поймано тестом `a multi-symbol CSV`, исправлено.

---

# Ревью 7 (2027-01-02, round 115): два дефекта моста из списка «оставлено владельцу» исправлены

## 1. `data.bars[symbol]` читал не то или ничего

JS приводит ключ свойства к строке до вызова ловушки `get`, так что индексатор получал `Symbol.toString()`. Для символа вне `SymbolCache` это идентификатор (`"XYZ R735QTJ8XC9X"`), который строковый индексатор не умел развернуть обратно — `undefined` молча. Для двух рынков одного тикера (BTCUSD на Coinbase и Bitfinex) строка одна и запись в кеше одна — `bars[bitfinex]` отдавал бар Coinbase. Исправление (`lib/bridge/index.mjs`): `Symbol.toPrimitive` с подсказкой `string` запоминает объект в одном слоте, ловушка забирает его, когда текст ключа совпадает, и передаёт индексатору сам `Symbol`. Плюс `MemberResolver`: строка в форме идентификатора разворачивается в `Symbol` и для `get(text)`.

Проверено (`InteropEdgesAlgorithm`): `bars[xyz]` для несубскрайбнутого XYZ → 1.5 (было undefined); `bars[coinbase]/bars[bitfinex]` → 100/200 (было 100/100); `bars['SPY']` по тексту → работает, `bars['IBM']` → null.

## 2. Строка вместо `Symbol` без подписки становилась US equity

`Marshal`: любая строка → `Symbol.Create(s, Equity, USA)`. `history('BTCUSD', 10)` до `addCrypto` отвечал пустотой, `marketOrder('MSFT', 10)` — Invalid-тикетом, и ничто не говорило почему. Теперь (ADR-32) строка — это `Symbol`, если это тикер подписанной бумаги, US equity, которую знают map-файлы (идентификатор резолвится в дату листинга, не в дефолтную), или идентификатор в строковой форме. Иначе — то, что делает собственная неявная конверсия LEAN: неизвестный символ (`SecurityIdentifier(ticker, 0)`: тип Base, без рынка), и мост пишет одну строку ошибки на тикер: `'BTCUSD' is the ticker of no subscribed security and of no US equity the map files know: it is passed as an unknown symbol, as LEAN's string conversion does (an order on it is invalid, its history is empty). Pass the Symbol that addCrypto(...) returned, or QCSymbol.create(...)`.

Первая версия отвергала такую строку на вызове. Полный прогон эквивалентности (384 порта) показал две регрессии: `StringToSymbolImplicitConversionRegressionAlgorithm` — собственный тест LEAN, который ждёт от `MarketOrder("PEPE", 1)` Invalid-тикет, а не исключение; `ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm` — передаёт `"AUDUSD"` в `GetSymbolProperties` как placeholder-символ. Контракт C# важнее моей строгости: placeholder оставлен, добавлена строка в лог. Селектор вселенной, вернувший тикеры, по-прежнему даёт US equity — так делают строковые перегрузки `AddUniverse` в LEAN.

## Как нашлись границы правила

Первая версия отвергала любой неизвестный тикер. Набор стратегий показал места, где тесты полагались на старый фолбэк, и для каждого проверено, что делает LEAN: `securities.containsKey('NWSA')` после переименования NWSA→FOXA (map-файлы знают оба тикера; правило map-файлов даёт верный идентификатор); селектор вселенной с тикерами (строковая перегрузка LEAN); `bars['IBM']` → null; `marketOrder('MSFT')` → Invalid (как в LEAN, ожидание сохранено).

## Регрессия, которую поймал корпус: `Symbol.toPrimitive`

Добавив `[Symbol.toPrimitive]` для канала ключа, я сначала отдавал строку для подсказок `default`/`number`, когда у объекта нет числового значения. Раньше цепочка `valueOf → toString` давала то же... кроме одного: для подсказки `number` раньше возвращалась **строка** (и JS сравнивал `TimeSpan`'ы по строковой форме: `timeOfDay < new TimeSpan(9, 30, 0)`), а я возвращал `NaN`. Четыре порта сломались: `FuturesExtendedMarketHoursRegressionAlgorithm`, `SecuritySessionRegressionAlgorithm`, `SecuritySessionWithChangeOfResolutionRegressionAlgorithm`, `TickDataFilteringAlgorithm` (алгоритм не вышел по `quit()`: `py.sub(time, orderTime) > timedelta(5 min)` всегда false — 707 410 точек вместо 26 983), `RegressionAlgorithm` (796 ордеров вместо 119). Поведение восстановлено один в один: число, если оно есть, иначе строка; канал ключа только для подсказки `string`. Прогоны: `tests/bridge` целиком, 10 затронутых workbench'ей `tests/strategies`, полный `tests/strategies` и полный корпус регрессии — см. раздел «Полный прогон» ниже.

## Полный прогон (round 115, финальная сборка рантайма этой ветки)

Требование протокола (docs/03-testing.md, REVIEW-LEDGER.md): весь корпус, вывод сохранён, каждое расхождение либо исправлено, либо записано с репродукцией. Машина: 4 ядра, интерпретаторная сборка (`RunAOTCompilation=false`), `QC_JOBS=3`.

| Прогон | Результат | Время |
|---|---|---|
| `tests/regression/equivalence.test.mjs` (C# в wasm против TS-порта, 384 порта: статистики, order events, ордера, графики, P&L) | 374 прошли, 1 пропущен (`CanRunLocally=false`), **7 упали** — все 7 вызваны изменениями этой ветки и исправлены (см. ниже); перепрогон семи на исправленном коде: 7/7 | 60 мин |
| `QC_REGRESSION=all tests/regression/csharp.test.mjs` (патченный движок против ожидаемых статистик LEAN, 802 определения) | **802 прошли, 0 упали** | 57 мин |
| `QC_REGRESSION=all tests/regression/typescript.test.mjs` (TS-порты против ожидаемых статистик LEAN) | **381 прошли, 1 пропущен, 0 упали** | 36 мин |
| `tests/fuzz/fuzz.test.mjs` (дифференциальный фуз: нативный LEAN против wasm-C# против TS на сгенерированных данных) | 16/16 | 2 мин |
| `tests/nunit` (NUnit-сьюты LEAN внутри wasm-рантайма, 322 fixture, 11 322 теста, против `tests/nunit/expectations.json`) | 11 104 прошли, 119 упали — все из списка известных (wasm-ограничения), 97 пропущены; неожиданных падений и неожиданных проходов нет | 20 мин |
| `tests/strategies` (3 файла) | 158/158 | 55 мин |
| `tests/bridge`, `tests/live`, `tests/cli`, `tests/indicators`, `tests/optimizer`, `tests/typings`, `tests/examples` | все зелёные (см. PR #63) | |

Семь падений эквивалентности и что за ними стояло:

| Алгоритм | Причина | Исправление |
|---|---|---|
| `StringToSymbolImplicitConversionRegressionAlgorithm` | собственный тест LEAN: `MarketOrder("PEPE", 1)` должен дать Invalid-тикет; первая версия правила тикеров бросала исключение | неизвестный тикер → placeholder LEAN + строка в лог (ADR-32) |
| `ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm` | `"AUDUSD"` в `GetSymbolProperties` как placeholder-символ | то же |
| `FuturesExtendedMarketHoursRegressionAlgorithm`, `SecuritySessionRegressionAlgorithm`, `SecuritySessionWithChangeOfResolutionRegressionAlgorithm` | сравнения `TimeSpan`'ов (`timeOfDay < new TimeSpan(9, 30, 0)`) шли через строковую форму; первая версия `Symbol.toPrimitive` отдавала `NaN` | порядок приведения восстановлен один в один |
| `TickDataFilteringAlgorithm` | `py.sub(time, orderTime) > timedelta(5 min)` всегда false → `quit()` не вызван: 707 410 точек вместо 26 983 | то же |
| `RegressionAlgorithm` | та же причина: 796 ордеров вместо 119 | то же |

Вывод для владельца: патч движка и мост воспроизводят статистики LEAN на всём корпусе (802 C# + 381 TS) и совпадают с C# событие в событие на 384 портах. Расхождений, оставленных без исправления, нет. Ошибки, которые корпус поймал, были **моими же изменениями этого раунда**, и ни одна не была бы видна по `tests/bridge`/`tests/strategies`: это и есть причина требовать полный прогон, а не выборку.
