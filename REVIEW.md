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

