# LEAN → Node.js: план порта движка QuantConnect на wasm + Mono с TypeScript-биндингом (бэктест + live с брокерами на JS)

Дата: 2026-12-23. Основание: LEAN master, коммит `b07eecfc0dfcb1cf375acface16fa080288327cb` (2026-12-22), `net10.0`, `QuantConnect.pythonnet 2.0.72`.

---

## 1. Цель и конечный результат

Цель: прикладной Python-код QuantConnect (стратегии, фреймворк-модели, кастомные индикаторы, кастомные данные) переносится на Node.js + TypeScript почти механически: `self` → `this`, `snake_case` → `camelCase`, остальное — тот же API LEAN. Работают оба режима: бэктест и live, причём брокеры и фиды в live пишутся на обычном JS (websocket, REST, `ws`, `undici`, что угодно из npm) и сами дёргают C#-движок при приходе данных и событий ордеров.

Конечный результат — npm-пакет (условно `@tad/lean-node`), который ставится `npm install` и работает локально на Linux/macOS/Windows без .NET SDK, без Docker и без облака. Состав пакета:

```
@tad/lean-node/
  runtime/                 # результат dotnet publish -r browser-wasm
    dotnet.js              # загрузчик рантайма (работает в Node ≥ 20)
    dotnet.native.wasm     # Mono-рантайм, собранный Emscripten
    dotnet.native.js
    dotnet.runtime.js
    *.wasm                 # managed-сборки QuantConnect.* в формате webcil
    data/                  # market-hours, symbol-properties и прочие метаданные LEAN (виртуальная ФС)
  lib/
    lean.mjs               # boot рантайма, прокси-классы, маршалинг, globalThis
    globals.mjs            # `import '@tad/lean-node/globals'` — аналог `from AlgorithmImports import *`
    live.mjs               # live-раннер: worker движка, адаптер брокера, step-цикл, SyncBridge
    api-manifest.json      # описание типов/членов/перегрузок, сгенерировано из сборок
  types.d.ts               # ambient-декларации: QCAlgorithm, Slice, Resolution, Symbol, LeanBrokerage, ... (camelCase)
  bin/lean-node.mjs        # CLI: lean-node backtest|live ./strategy.ts --data ./data --config ./config.json
```

Стратегия пользователя (одна и та же для бэктеста и live):

```ts
import '@tad/lean-node/globals';

export class BasicTemplate extends QCAlgorithm {
  private spy!: Symbol;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100_000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 1);
      this.debug('Purchased Stock');
    }
  }
}
```

Брокер пользователя (обычный JS-класс, живёт на главном потоке Node, движок его не блокирует):

```ts
import { LeanBrokerage, type OrderSnapshot, type HistoryRequest } from '@tad/lean-node/live';

export class MyExchange extends LeanBrokerage {
  readonly name = 'MyExchange';
  readonly accountBaseCurrency = 'USDT';
  private ws!: WebSocket;

  async connect() {
    this.ws = new WebSocket('wss://...');
    this.ws.on('message', (raw) => {
      const t = parse(raw);
      this.emitTick({ symbol: t.symbol, time: t.ts, price: t.price, quantity: t.qty, tickType: TickType.Trade });
    });
    // ... приватный канал → this.emitOrderEvent({...}), this.emitAccountChanged({...})
  }
  subscribe(symbols, tickTypes) { /* подписка на стрим */ }
  async placeOrder(o: OrderSnapshot) { /* REST */ return true; }
  async cancelOrder(o: OrderSnapshot) { return true; }
  async getCashBalance() { return [{ currency: 'USDT', amount: 1234.5 }]; }
  async getAccountHoldings() { return []; }
  async getOpenOrders() { return []; }
  async getHistory(req: HistoryRequest) { /* REST klines → бары */ return []; }
}
```

Запуск: `npx lean-node backtest ./strategy.ts` → статистика в консоль, в `./results/` — JSON с чартами, ордерами и статистикой в формате `BacktestingResultHandler`. `npx lean-node live ./strategy.ts --brokerage ./my-exchange.ts` → движок в worker-потоке, брокер на главном потоке, остановка по SIGINT с корректным `onEndOfAlgorithm`.

---

## 2. Техническая база: что доступно в .NET 10 и что нет

- Единственный поддерживаемый wasm-таргет в .NET 10 — `browser-wasm` (Mono-рантайм, скомпилированный Emscripten, workload `wasm-tools`). Несмотря на имя, `dotnet.js` определяет Node как хост и грузит ассеты через `fs`; это штатный сценарий (на нём гоняются тесты самого рантайма).
- WASI в .NET 10 нет: workload `wasi-experimental` удалён ещё из .NET 9 и в .NET 10 не вернулся. `node:wasi` как путь не рассматривается.
- JS-интероп: `System.Runtime.InteropServices.JavaScript` — атрибуты `[JSExport]` (JS вызывает C#) и `[JSImport]` (C# вызывает JS), только статические методы. Поддерживаемые типы: примитивы, `string`, `DateTime`, `byte[]`/`int[]`/`double[]`/`string[]`, `JSObject`, `Task`/`Task<T>`, делегаты `Action`/`Func`, `object` через `JSType.Any`, исключения в обе стороны. Вызов JS → C# и C# → JS синхронный; `Task<T>` из JS можно только `await`-ить в асинхронном C#-коде, блокирующий `.Result` на единственном потоке — дедлок.
- Многопоточность: в .NET 10 остаётся экспериментальной (пакеты `Microsoft.NET.WebAssembly.Threading` 10.0.x и `Microsoft.NETCore.App.Runtime.Mono.multithread.browser-wasm`), с открытыми багами (например, `SynchronizationLockException` в `System.Threading.Timer` при `WasmEnableThreads=true`). Проект проектируется строго однопоточным внутри wasm; `new Thread(...).Start()` в однопоточном wasm бросает `PlatformNotSupportedException`. Параллелизм берётся из Node (`worker_threads`): один wasm-экземпляр на воркер.
- Сеть внутри wasm: `System.Net.Sockets` отсутствует, `HttpClient` работает поверх fetch, `ClientWebSocket` — поверх JS WebSocket. Сетевой код в проекте целиком на стороне JS; C# сети не касается.
- Память: wasm32, потолок 4 ГБ на экземпляр (`EmccMaximumHeapSize`), memory64 в .NET 10 не поставляется.
- Режимы исполнения: интерпретатор Mono (по умолчанию) или AOT (`RunAOTCompilation=true`, в .NET 10 по умолчанию включён `WasmStripILAfterAOT`). Reflection.Emit и `Expression.Compile()` работают в интерпретаторе; под AOT динамически сгенерированный код исполняется интерпретатором (mixed mode).
- Нативного кода в ядре LEAN нет: ни одного `DllImport`/`NativeLibrary` в Common, Algorithm, Algorithm.Framework, Indicators, Engine, AlgorithmFactory, Configuration, Logging, Compression, Queues, Messaging, Brokerages, Api. Все NuGet-зависимости — managed: Accord 3.6, MathNet.Numerics 5, NodaTime 3, Newtonsoft.Json 13, QLNet, protobuf-net 3, fasterflect 3, CloneExtensions, DotNetZip, SharpZipLib, System.ComponentModel.Composition, Microsoft.IO.RecyclableMemoryStream, RestSharp, CsvHelper.

Вывод: сборка ядра LEAN в один кроссплатформенный wasm-бандл технически возможна; весь объём работы — в снятии потоков и блокирующих ожиданий, замене дискового IO на хост-функции Node, вынесении транспорта брокеров в JS и в самом JS-биндинге.

---

## 3. Инвентаризация LEAN: что именно мешает запуску в однопоточном wasm

Цифры по коммиту `b07eecfc` (без Tests, ToolBox). `Engine` ссылается на Brokerages, Api, Algorithm.CSharp, AlgorithmFactory, Algorithm, Compression, Configuration, Indicators, Common, Logging — все они попадают в бандл.

**Бэктест-путь — потоки и блокировки:**
- `Engine/Engine.cs:77` — `Task.Run(StaticInitializations)` + `.Result` на строке 121 (загрузка MarketHoursDatabase); в однопоточном рантайме дедлок. Делается синхронным.
- `Engine/Engine.cs:352-384` — `Isolator.ExecuteWithTimeLimit(...)`: `Task.Factory.StartNew(codeBlock)` + `MonitorTask` с `Thread.Sleep` в цикле (`Common/Isolator.cs:70`). Дедлок. Обходится флагом: `codeBlock()` inline.
- `Engine/Engine.cs:444` — `Thread.Sleep` в цикле ожидания result handler'а. Убирается вместе с его потоком.
- `Engine/Results/BaseResultsHandler.cs:519` — `_updateRunner = new Thread(Run)`; `BacktestingResultHandler.Run` крутит `ExitEvent.WaitOne(50)`. Заменяется вызовом `PumpOnce()` из основного цикла.
- `Common/Util/WorkerThread.cs` — поток для `Isolator`; не создаётся.
- `Engine/DataFeeds/WorkScheduling/WeightedWorkScheduler.cs` — планировщик подкачки подписок в `FileSystemDataFeed`; нужен однопоточный режим (работа в вызывающем потоке).
- `Common/Data/DataMonitor.cs`, `Common/OS.cs` — фоновые мониторы; отключаются.
- `Thread.Sleep` всего 11 вхождений в ядре.

**Live-путь — потоки и блокировки (всё это заменяется push-моделью):**
- `Engine/DataFeeds/LiveSynchronizer.cs:112` — `_newLiveDataEmitted.Wait()` без таймаута внутри `StreamData()`: главный цикл спит, пока producer-поток не положит данные. В wasm это блокирует event loop Node, и producer'а (websocket-колбэка) никогда не будет.
- `Engine/AlgorithmManager.cs:191` — `foreach (var timeSlice in Stream(...))`: тело цикла (строки 191–660) не вынесено в метод; внутри per-slice вызовы `realtime.ScanPastEvents(time)`, `transactions.ProcessSynchronousEvents()`, `results.ProcessSynchronousEvents()`, `realtime.SetTime(...)`. Нужен рефакторинг в `Begin / ProcessTimeSlice / End`.
- `Engine/RealTime/LiveTradingRealTimeHandler.cs:140` — `_realTimeThread = new Thread(Run)`, цикл `while (!cancelled) { ScanPastEvents; Thread.Sleep }` (строка 177). Заменяется вызовом `Tick(utcNow)` из шага.
- `Engine/DataFeeds/BaseDataExchange.cs:147` — поток `ConsumeEnumerators()` для кастомных данных и universe в live; `LiveTradingDataFeed` создаёт его в `GetBaseDataExchange()` (virtual, строка 192). Заменяется шаговой версией `PumpOnce()`.
- `Engine/DataFeeds/RealTimeScheduleEventService.cs`, `Common/RealTimeSynchronizedTimer.cs` — таймеры на потоках; заменяются JS-таймерами.
- `Engine/TransactionHandlers/BrokerageTransactionHandler.cs:299` — уже есть режим `OrderRequestProcessingPool.Synchronous` при `ConcurrencyEnabled=false`; `ticket.OrderSet.WaitOne(timeout)` (строка 421) в этом режиме возвращается сразу. Используется как есть.
- `Engine/Results/LiveTradingResultHandler.cs` — поток обновлений; заменяется `PumpOnce()`.
- `Common/Brokerages/DefaultBrokerageMessageHandler.cs:195` — `Task.Run` с задержкой для проверки переподключения после disconnect; в однопоточном wasm таска не стартует. Заменяется дедлайном, проверяемым на каждом шаге.
- `Engine/Setup/BrokerageSetupHandler.cs` — при старте синхронно вызывает `brokerage.Connect()` (195), `GetCashBalance()` (379), `GetAccountHoldings()` (424), `GetOpenOrders()` (492) и историю для warm-up. Это единственные места, где C# ждёт ответа от брокера синхронно.
- `Brokerages/Brokerage.cs` — абстрактная база с реализацией событий (`OnOrderEvents`, `OnAccountChanged`, `OnMessage`, `OnOrderIdChanged`, `OnOptionPositionAssigned`, ...) — переиспользуется как база для JS-обёртки. `IBrokerage` — 23 члена.
- `Engine/DataFeeds/AggregationManager.cs` — агрегатор тиков в бары по подпискам, чистый C#, используется всеми брокерами LEAN; переиспользуется: JS пушит тики, агрегатор строит бары/квоты.
- `Brokerages/Paper/PaperBrokerage.cs`, `Brokerages/Backtesting/BacktestingBrokerage.cs` — paper-исполнение на C#; компилируются в бандл и могут использоваться поверх JS-фида без собственного брокера.

**Загрузка плагинов через MEF** — `Common/Util/Composer.cs`: сканирует каталог (`Directory.EnumerateFiles(..., "*.dll")`, `Assembly.LoadFrom`) и строит `AggregateCatalog`. В wasm сборок на диске нет. Заменяется явным списком `AssemblyCatalog`.

**Загрузка алгоритма** — `AlgorithmFactory/Loader.cs`: ветки `Language.Python` и `Language.CSharp` (`Assembly.LoadFrom`). Обе непригодны; `BacktestingSetupHandler.CreateAlgorithmInstance` — `virtual`, `BrokerageSetupHandler` наследует; переопределяется и возвращает JS-обёртку.

**Дисковый IO** — 32 места `File.*`/`FileStream`/`StreamReader` в Common+Engine (`MarketHoursDatabase`, `SymbolPropertiesDatabase`, `Config`, `LocalObjectStore`, `LeanDataWriter`). Рыночные данные читаются через `IDataProvider.Fetch(string key) → Stream` (`DefaultDataProvider`, поверх него `ZipDataCacheProvider`, `LocalDiskMapFileProvider`, `LocalDiskFactorFileProvider`) — подменяется без правок потребителей.

**pythonnet** — `using Python.Runtime;` в 1077 файлах Common, из них 969 — сгенерированные `Common/Data/Fundamental/Generated/*.cs` с неиспользуемым `using`. Реально используют `PyObject`/`Py.GIL`: ~110 файлов (Common/Python — 29, Common/Securities — 14, Common/Exceptions — 10, Algorithm — 17, Algorithm.Framework — 19, Indicators — 13, Engine — 2, AlgorithmFactory — 3, Common/Data/UniverseSelection — 7). Python в проекте не нужен и удаляется целиком.

**Корпус для проверки паритета**: 727 C#-алгоритмов в `Algorithm.CSharp/` с `ExpectedStatistics` и 458 Python-алгоритмов в `Algorithm.Python/`. Готовые регрессионные тесты для TS-порта.

---

## 4. Архитектура: общий слой C# и биндинг

### 4.1. Проект `Lean.Node` (`RuntimeIdentifier=browser-wasm`, `OutputType=Exe`)

Ссылается на: Common, Algorithm, Algorithm.Framework, Indicators, Engine (и транзитивно Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues. Launcher, Research, ToolBox, Optimizer, Report — не включаются.

Компоненты:

- **`ObjectRegistry`** — таблица `int handle → object` со свободным списком и счётчиком ссылок. Любой managed-объект, уходящий в JS, получает handle; JS хранит только число. Handle'ы валидны только в потоке, где живёт wasm-экземпляр.
- **`Marshal`** — преобразование значений на границе. В JS уходят: `bool/int/long/double/decimal` → `number` (decimal через `double`), `string`, `DateTime` → `number` (мс Unix UTC, JS оборачивает в `Date`), `TimeSpan` → `number` (мс), enum → `number`, `null`, массивы примитивов → typed arrays, всё остальное → `{h: handle, t: typeId}`. Из JS приходят: примитивы, `Date`, `{h}`-ссылки, функции как `JSObject` (оборачиваются в `Action<T>`/`Func<T,R>` с вызовом через `[JSImport] invokeCallback`), классы-типы как `{t: typeId}` (для generic-вызовов вроде `history(TradeBar, ...)`).
- **`MemberResolver`** — по `(typeId, camelCaseName, arity, runtime-типы аргументов)` выбирает перегрузку (аналог `MethodBinder` в pythonnet). Имя приводится `camelCase → PascalCase` («первая буква в верхний регистр»), коллизии и исключения задаются в манифесте явно. Результат кэшируется.
- **`[JSExport]` точки входа** (статические): `init(configJson)`, `call(h, member, args)`, `get(h, member)`, `set(h, member, value)`, `construct(typeId, args)`, `release(h)`, `getStatic(typeId, member)`, `enumValues(typeId)`, `createAlgorithm(jsInstance)`, `runBacktest() → resultJson`; для live — `liveStart()`, `liveStep(utcNowMs)`, `liveStop()`, `pushTicks(...)`, `pushBar(...)`, `emitOrderEvent(...)`, `emitOrderIdChanged(...)`, `emitAccountChanged(...)`, `emitMessage(...)`, `emitDisconnected()`, `emitReconnected()`, `emitOptionAssignment(...)`, `emitDelisting(...)`, `emitNewBrokerageOrder(...)`. Аргументы и результат — `object`/`object[]` с `JSType.Any`; JSON только как запасной вариант.
- **`[JSImport]` хост-функции** (модуль `lean-host`, реализован в `lean.mjs`/`live.mjs`): `readFile(path) → byte[]`, `exists(path) → bool`, `writeFile(path, bytes)`, `listDir(path) → string[]`, `log(level, message)`, `invokeCallback(fn, args) → any`, `progress(pct, message)`; для брокера — `brokerPlaceOrder(orderJson) → bool`, `brokerUpdateOrder(orderJson) → bool`, `brokerCancelOrder(orderJson) → bool`, `brokerIsConnected() → bool`, `brokerSubscribe(symbolId, tickType)`, `brokerUnsubscribe(symbolId, tickType)`, `brokerGetCashBalance() → json`, `brokerGetAccountHoldings() → json`, `brokerGetOpenOrders() → json`, `brokerGetHistory(requestJson) → json`, `brokerLookupSymbols(requestJson) → json`, `brokerDisconnect()`.
- **`AlgorithmJsWrapper : IAlgorithm`** — зеркало `AlgorithmPythonWrapper` (1343 строки). Внутри: managed-экземпляр `QCAlgorithm` и `JSObject` пользовательского экземпляра. При создании проверяется, какие хуки определены в JS-классе; определённые — вызываются через JS, остальные члены `IAlgorithm` (80 членов) делегируются managed-базе. Хуки: `initialize`, `onData`, `onOrderEvent`, `onEndOfDay`, `onEndOfAlgorithm`, `onSecuritiesChanged`, `onMarginCall`, `onMarginCallWarning`, `onWarmupFinished`, `onSplits`, `onDividends`, `onDelistings`, `onSymbolChangedEvents`, `onBrokerageMessage`, `onBrokerageDisconnect`, `onBrokerageReconnect`, `onFrameworkData`, `onFrameworkSecuritiesChanged`, `onAssignmentOrderEvent`, `onCommand`.
- **Обёртки для duck-typing** — по образцу `BasePythonWrapper<T>`: `AlphaModelJsWrapper`, `PortfolioConstructionModelJsWrapper`, `RiskManagementModelJsWrapper`, `ExecutionModelJsWrapper`, `UniverseSelectionModelJsWrapper`, `FeeModelJsWrapper`, `SlippageModelJsWrapper`, `FillModelJsWrapper`, `BuyingPowerModelJsWrapper`, `SecurityInitializerJsWrapper`, `JsIndicator` (аналог `PythonIndicator`), `JsData` (аналог `PythonData`: `getSource`/`reader` вызываются из C#), `JsConsolidator`. Единая база `BaseJsWrapper<TInterface>`: валидация наличия членов интерфейса в JS-объекте, кэш, обработка исключений.
- **`NodeDataProvider : IDataProvider`** — `Fetch(key)` → `readFile` → `MemoryStream`; `ZipDataCacheProvider`, map/factor-провайдеры работают поверх него без изменений.
- **`NodeObjectStore : IObjectStore`** — через `readFile`/`writeFile`/`listDir`.
- **`NodeResultHandler : BacktestingResultHandler`** и **`NodeLiveResultHandler : LiveTradingResultHandler`** — без фонового потока: `PumpOnce()` дёргается из главного цикла/шага; результат бэктеста сериализуется в JSON; в live статистика/чарты отдаются в JS событием `status` с заданным интервалом.
- **`NodeSetupHandler : BacktestingSetupHandler`** и **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `CreateAlgorithmInstance` возвращает `AlgorithmJsWrapper`; live-вариант создаёт `BrokerageJsWrapper` вместо поиска `IBrokerageFactory` через Composer, `IApi` → `NodeApi` (no-op, без облака QC).
- **`NodeLogHandler : ILogHandler`** — в `log` хоста.
- **`Program.Main`** — пустой; вся инициализация через `[JSExport] init(configJson)`: `Config.Reset()` + `MergeCommandLineArgumentsWithConfiguration`, настройка `Composer`, `Globals`, `Log.LogHandler`, сборка `BacktestNodePacket`/`LiveNodePacket` без `JobQueue`.

Правки самого LEAN (минимальные, в форке, под `#if BROWSER` или по `OperatingSystem.IsBrowser()`):
1. `Engine.cs`: синхронная загрузка MHDB вместо `Task.Run`; `Isolator` обходится; цикл ожидания результатов без `Thread.Sleep`.
2. `AlgorithmManager.cs`: тело `Run` разбивается на `Begin(...)`, `ProcessTimeSlice(TimeSlice)`, `End()`; `Run` становится `Begin; foreach Process; End` — бэктест не меняется, live дёргает `ProcessTimeSlice` по шагам.
3. `BaseResultsHandler.cs`: не стартовать `_updateRunner`, публичный `PumpOnce()`.
4. `LiveSynchronizer.cs`: вариант без `Wait()` — `TryGetTimeSlice(utcNow, out TimeSlice)`: если с прошлого слайса пришли данные или истёк интервал шага — собрать слайс через `SubscriptionSynchronizer`, иначе вернуть `false`.
5. `LiveTradingRealTimeHandler.cs`: не стартовать `_realTimeThread`; публичный `Tick(utcNow)` с содержимым одной итерации `Run()` (`ScanPastEvents`, смена торгового дня).
6. `BaseDataExchange.cs`: `ConsumeEnumerators()` → `protected`; шаговый наследник `StepDataExchange` с `PumpOnce()` и пустым `Start()`.
7. `DefaultBrokerageMessageHandler.cs`: вместо `Task.Run` — дедлайн, проверяемый методом `CheckDeadlines(utcNow)` из шага.
8. `Composer.cs`: конструктор с явным списком сборок.
9. `DataMonitor.cs`, `OS.cs`: не стартовать потоки.
10. `WeightedWorkScheduler.cs`: однопоточный режим.
11. `MarketHoursDatabase`/`SymbolPropertiesDatabase` и остальные `File.*`: чтение из виртуальной ФС Emscripten (файлы кладутся в бандл через `WasmFilesToIncludeInFileSystem`), код не меняется, если `Globals.DataFolder` указывает в VFS; рыночные данные идут через `NodeDataProvider` с хост-путями.

### 4.2. Слой JS/TS (`lib/lean.mjs`, `types.d.ts`)

- **Boot**: `const { getAssemblyExports, setModuleImports, Module } = await dotnet.withModuleConfig({...}).create()`; `setModuleImports('lean-host', {...})` регистрирует хост-функции; `exports = await getAssemblyExports('Lean.Node.dll')`.
- **Прокси-классы** генерируются в рантайме из `api-manifest.json`: для каждого типа — JS-класс, у экземпляра поле `__h` (handle). Методы: `addEquity(...args) { return wrap(exports.Lean.Node.Bridge.Call(this.__h, 'addEquity', unwrap(args))) }`. Свойства — `get`/`set`. Статические члены и enum'ы — на самом классе (`Resolution.Minute`). Словари LEAN (`Slice`, `TradeBars`, `Securities`, `Portfolio`) получают `get(key)`, `has(key)`, `keys()`, `values()`, `[Symbol.iterator]`.
- **`QCAlgorithm` в JS** — прокси-класс, конструктор создаёт managed-экземпляр и регистрирует JS-`this` как объект хуков. Пользователь наследуется обычным `extends`.
- **Время жизни**: `FinalizationRegistry` на JS-обёртках → `release(h)`; `JSObject` для колбэков освобождаются на стороне C# при `Dispose` владельца.
- **Исключения**: C# → JS как `Error` с сообщением и managed-стеком; JS внутри хука → C# как `JSException` → `algorithm.SetRuntimeError(...)` → штатное завершение с ошибкой.
- **`globals.mjs`**: `Object.assign(globalThis, { QCAlgorithm, Slice, Resolution, Symbol, ... })` по списку из манифеста. `types.d.ts` объявляет их в `declare global { ... }`.
- **Исполнение бэктеста**: один синхронный вызов `runBacktest`, event loop потока заблокирован на время бэктеста, поэтому CLI запускает каждый бэктест в `worker_threads`. Параллельные бэктесты/оптимизация — N воркеров.

### 4.3. Генератор `types.d.ts` и манифеста (`tools/ApiGen`, обычное .NET-консольное приложение, запускается на этапе сборки)

Аналог `quantconnect-stubs-generator`. Рефлексия по `QuantConnect.*.dll` + XML-документация:
- Типы: классы, интерфейсы, enum'ы, структуры из `QuantConnect.*` (публичные), плюс типы BCL в сигнатурах (`DateTime` → `Date`, `TimeSpan` → `TimeSpan`-обёртка, `IEnumerable<T>` → `Iterable<T>`, `Dictionary<K,V>` → обёртка с `get/has/keys`, `decimal/double/int/long` → `number`, `Func/Action` → функциональные типы).
- Члены → `camelCase` (методы, свойства, поля, события). Имена типов и enum-членов остаются `PascalCase` (`Resolution.Minute`, `OrderType.MarketOnOpen`) — соглашение TypeScript; переключается одной опцией генератора.
- Перегрузки → TS overload signatures; generic-методы (`History<T>`) → первый параметр `type: Constructor<T>`.
- Исключаются: `[Obsolete]` (опционально с `@deprecated`), всё, что помечено `[JsHidden]` в форке.
- XML `<summary>`/`<param>` → JSDoc.
- Выход: `types.d.ts` и `api-manifest.json` (typeId, имя, члены, перегрузки с типами параметров, флаги static/property/enum). Контракт брокера (`LeanBrokerage`, DTO-типы) описывается вручную в `live.d.ts` и включается в `types.d.ts`.

---

## 5. Архитектура live: брокер на JS, движок на C# по шагам

### 5.1. Модель потоков в Node

```
главный поток (transport)                       engine worker (worker_threads)
┌──────────────────────────────┐                ┌──────────────────────────────────────┐
│ MyExchange extends           │  MessagePort   │ dotnet.js + Lean.Node.wasm           │
│ LeanBrokerage                │ ──events────▶  │ BrokerAdapter (JS-половина обёртки)  │
│  websocket / REST / reconnect│ ◀──commands──  │ стратегия пользователя (TS)          │
│  state mirror: cash,         │                │ step-цикл: setInterval + onData      │
│  holdings, open orders       │  SyncBridge    │                                      │
│  kill-switch при падении     │ ◀─SAB/Atomics─▶│ C#: BrokerageJsWrapper, движок       │
└──────────────────────────────┘                └──────────────────────────────────────┘
```

- **Transport (главный поток)**: экземпляр пользовательского брокера. Держит соединения, переподключается, ведёт зеркало состояния (баланс, позиции, открытые ордера), чтобы отвечать на запросы движка без обращения к сети. Если engine worker упал — transport жив и выполняет kill-switch (отмена открытых ордеров / уведомление), это настраивается.
- **Engine worker**: wasm-рантайм, стратегия, `BrokerAdapter` — тонкая JS-прослойка, которая принимает события из `MessagePort` и вызывает `[JSExport]`-методы C#, а `[JSImport]`-вызовы C# превращает в команды transport'у.
- **События transport → engine** (`port.postMessage`): `tick`, `bar`, `orderEvent`, `orderIdChanged`, `accountChanged`, `message`, `disconnected`, `reconnected`, `optionAssignment`, `delisting`, `newBrokerageOrder`. Тики батчатся: один `postMessage` на пачку, payload — `Float64Array` (`timeMs, symbolIdx, price, qty, bid, bidSize, ask, askSize, flags`) + таблица символов на сессию; это убирает per-tick overhead `postMessage` и маршалинга.
- **Команды engine → transport**: `placeOrder`, `updateOrder`, `cancelOrder`, `subscribe`, `unsubscribe`, `disconnect`. Все fire-and-forget: C# `PlaceOrder` возвращает `true` («принят к отправке»), фактический результат приходит событием `orderEvent` со статусом `Submitted`/`Invalid`/`Filled` — ровно так ведут себя асинхронные брокеры в самом LEAN.
- **SyncBridge (синхронные запросы engine → transport)**: `SharedArrayBuffer` + `Atomics.wait`/`Atomics.notify` + `receiveMessageOnPort` (паттерн `synckit`). Используется только там, где C# по контракту LEAN ждёт ответа синхронно: `getCashBalance`, `getAccountHoldings`, `getOpenOrders` (старт и сверка после переподключения), `getHistory` (warm-up и `this.history()` из стратегии), `lookupSymbols` (цепочки опционов/фьючерсов), `isConnected`. Transport отвечает асинхронно (из зеркала или через REST), engine в это время стоит — в стартовой фазе это допустимо, в `this.history()` из `onData` — осознанная цена, как и в LEAN.
- **Однопоточный режим** (опция): брокер и движок в одном потоке, без SAB. Работает, когда все синхронные ответы брокер может дать без сети (зеркало состояния заполнено до `liveStart`, история — из локальных файлов через `NodeDataProvider`). Удобен для отладки и paper-режима.

### 5.2. Контракт брокера на TS (`LeanBrokerage`)

Пользователь наследует `LeanBrokerage` (EventEmitter) и реализует:

```ts
abstract class LeanBrokerage {
  abstract readonly name: string;
  abstract readonly accountBaseCurrency: string;
  abstract connect(): Promise<void>;                 // вызывается до старта движка
  abstract disconnect(): Promise<void>;
  abstract isConnected(): boolean;
  abstract subscribe(symbols: SymbolSnapshot[], tickTypes: TickType[]): void;
  abstract unsubscribe(symbols: SymbolSnapshot[], tickTypes: TickType[]): void;
  abstract placeOrder(order: OrderSnapshot): Promise<boolean>;
  abstract updateOrder(order: OrderSnapshot): Promise<boolean>;
  abstract cancelOrder(order: OrderSnapshot): Promise<boolean>;
  abstract getCashBalance(): Promise<CashAmount[]>;
  abstract getAccountHoldings(): Promise<HoldingSnapshot[]>;
  abstract getOpenOrders(): Promise<OrderSnapshot[]>;
  getHistory(req: HistoryRequest): Promise<BarSnapshot[] | TickSnapshot[]> { return Promise.resolve([]); }
  lookupSymbols(req: LookupRequest): Promise<SymbolSnapshot[]> { return Promise.resolve([]); }

  // методы для push в движок (реализованы в базе, зовутся из кода пользователя)
  protected emitTick(t: TickSnapshot): void;
  protected emitBar(b: BarSnapshot): void;
  protected emitOrderEvent(e: OrderEventSnapshot): void;       // orderId, brokerIds, status, fillPrice, fillQuantity, fee, feeCurrency, message, time
  protected emitOrderIdChanged(orderId: number, brokerIds: string[]): void;
  protected emitAccountChanged(currency: string, cashBalance: number): void;
  protected emitMessage(type: BrokerageMessageType, code: string, text: string): void;
  protected emitDisconnected(): void;
  protected emitReconnected(): void;
  protected emitOptionAssignment(e: OrderEventSnapshot): void;
  protected emitDelisting(symbol: SymbolSnapshot, time: number): void;
  protected emitNewBrokerageOrder(order: OrderSnapshot): void;
}
```

DTO — плоские JSON-объекты (handle'ы C# не пересекают границу потоков): `SymbolSnapshot { value, id, market, securityType }` (`id` — `Symbol.ID.ToString()` LEAN, обратное восстановление `Symbol` на C#-стороне через `SymbolCache`/`Symbol.Create`), `OrderSnapshot` — сериализация `Order` штатным `OrderJsonConverter` LEAN, `TickSnapshot`, `BarSnapshot`, `CashAmount`, `HoldingSnapshot`, `HistoryRequest`. Базовый класс `LeanBrokerage` отвечает за транспорт в worker (`MessagePort`, батчинг тиков, обработка `SyncBridge`-запросов — вызывает соответствующий `get*`/`getHistory` и кладёт ответ в SAB).

### 5.3. C#-сторона live

- **`BrokerageJsWrapper : Brokerage, IDataQueueHandler, IDataQueueUniverseProvider`** — абстрактные методы `Brokerage` (`PlaceOrder`, `UpdateOrder`, `CancelOrder`, `Connect`, `Disconnect`, `IsConnected`, `GetOpenOrders`, `GetAccountHoldings`, `GetCashBalance`, `GetHistory`) → `[JSImport] broker*`. `IDataQueueHandler.Subscribe(config, handler)` → `AggregationManager.Add(config, handler)` + `brokerSubscribe`; `Unsubscribe` симметрично. `[JSExport] pushTicks(batch)` → для каждого тика `new Tick(...)` → `AggregationManager.Update(tick)` → агрегатор обновляет консолидаторы подписок и дёргает `handler` → флаг «есть новые данные» для синхронизатора. `[JSExport] emitOrderEvent(...)` → ищет `Order` по id в `algorithm.Transactions`, строит `OrderEvent`, зовёт `OnOrderEvents` базы → `BrokerageTransactionHandler.HandleOrderEvents` → применяется в `ProcessSynchronousEvents` на ближайшем шаге. Остальные `emit*` → соответствующие `On*` базы `Brokerage`.
- **`NodeLiveDataFeed : LiveTradingDataFeed`** — `GetDataQueueHandler()` → `BrokerageJsWrapper`; `GetBaseDataExchange()` → `StepDataExchange`.
- **`NodeLiveSynchronizer`** — `TryGetTimeSlice(utcNow, out slice)` без блокировок: слайс собирается, если пришли данные или истёк `live-step-interval` (пустой слайс двигает время: scheduled events, `onData` не вызывается, консолидаторы сканируются).
- **`NodeLiveRealTimeHandler : LiveTradingRealTimeHandler`** — без потока, `Tick(utcNow)`.
- **`NodeLiveResultHandler : LiveTradingResultHandler`** — без потока, `PumpOnce()`, статистика в JS событием `status` раз в `live-status-interval`.
- **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `BrokerageJsWrapper` вместо фабрики через Composer; `Connect()` считается выполненным (JS подключился до `liveStart`); загрузка баланса/позиций/ордеров и warm-up-история — через `SyncBridge`; `IApi` → `NodeApi` (no-op).
- **`BrokerageTransactionHandler`** — `ConcurrencyEnabled=false` → `OrderRequestProcessingPool.Synchronous`; без правок.
- **`NodeBrokerageMessageHandler : DefaultBrokerageMessageHandler`** — дедлайн переподключения вместо `Task.Run`, проверка на шаге.
- **`TimeProvider`** — `RealTimeProvider` (`DateTime.UtcNow` в wasm берётся из JS-часов). Для replay/paper — `ManualTimeProvider`, время задаёт JS (`liveSetTime(ms)`): можно прогонять live-контур на исторических данных и сверять с бэктестом.
- **`PaperBrokerage`** (C#, из `Brokerages/Paper`) — доступен как исполнение для paper-режима поверх JS-фида: JS-брокер реализует только данные (`subscribe`/`emitTick`), ордера исполняются на C# по приходящим ценам.

### 5.4. Шаг движка (`[JSExport] liveStep(utcNowMs)`)

Вызывается из engine worker: по `setInterval` с `live-step-interval` (по умолчанию 250 мс) и, при `step-on-data=true`, сразу после `pushTicks`. Последовательность внутри одного шага:
1. `realtime.Tick(utcNow)` — scheduled events, смена торгового дня, обновление market hours.
2. `customExchange.PumpOnce()` — кастомные данные и universe-подписки.
3. `brokerageMessageHandler.CheckDeadlines(utcNow)` — таймаут переподключения.
4. `if (synchronizer.TryGetTimeSlice(utcNow, out slice)) algorithmManager.ProcessTimeSlice(slice)` — внутри штатно: `onData`, `ProcessSynchronousEvents` транзакций (применение `OrderEvent`'ов, пришедших от JS), `results.ProcessSynchronousEvents`, `realtime.SetTime`.
5. `results.PumpOnce()` — обновление статистики/чартов, событие `status` в JS по интервалу.
6. Возврат в event loop — до следующего события/таймера. Пока шаг идёт, события от transport копятся в `MessagePort`; длинный `onData` не теряет тики, а задерживает их.

Остановка: `liveStop()` → `algorithmManager.SetStatus(Stopped)` → `End()` (`onEndOfAlgorithm`, финальный `PumpOnce`) → `brokerDisconnect()`.

---

## 6. Правила переноса прикладного Python-кода на TypeScript

| Python (LEAN PEP8 API) | TypeScript (lean-node) |
|---|---|
| `class MyAlgo(QCAlgorithm):` | `class MyAlgo extends QCAlgorithm {` |
| `self.add_equity("SPY", Resolution.MINUTE)` | `this.addEquity('SPY', Resolution.Minute)` |
| `def on_data(self, data: Slice):` | `onData(data: Slice) {` |
| `data[symbol]`, `data.bars[symbol]` | `data.get(symbol)`, `data.bars.get(symbol)` |
| `data.contains_key(symbol)` | `data.has(symbol)` |
| `self.portfolio.invested` | `this.portfolio.invested` |
| `self.schedule.on(self.date_rules.every_day(), self.time_rules.at(9, 30), self.rebalance)` | `this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(9, 30), () => this.rebalance())` |
| `self.history(symbol, 10, Resolution.DAILY)` → `DataFrame` | `this.history(symbol, 10, Resolution.Daily)` → `TradeBar[]` (DataFrame не портируется; есть `toColumns()` → `{time: Float64Array, close: Float64Array, ...}`) |
| `self.history[TradeBar](symbol, 10)` | `this.history(TradeBar, symbol, 10)` |
| `timedelta(minutes=5)` | `TimeSpan.fromMinutes(5)` |
| `datetime(2020, 1, 1)` / `self.time` | `new Date(Date.UTC(2020, 0, 1))` / `this.time` (JS `Date`) |
| `Decimal`, `float` | `number` (float64) |
| `class MyAlpha(AlphaModel): def update(self, algorithm, data)` | `class MyAlpha extends AlphaModel { update(algorithm, data) }` |
| `class MyIndicator(PythonIndicator)` | `class MyIndicator extends JsIndicator` |
| `class MyData(PythonData): def get_source / def reader` | `class MyData extends JsData { getSource(...) / reader(...) }` |
| `self.set_warm_up(20)` | `this.setWarmUp(20)` |
| `self.log(f"...")`, `self.debug(...)` | `this.log(\`...\`)`, `this.debug(...)` |
| `Resolution.MINUTE`, `OrderStatus.FILLED` | `Resolution.Minute`, `OrderStatus.Filled` |
| `None`, `True`, `is None` | `null`, `true`, `=== null` |
| `self.live_mode` | `this.liveMode` |
| `def on_brokerage_disconnect(self)` | `onBrokerageDisconnect() {` |
| `pandas`/`numpy` в стратегии | не поддерживается; typed arrays / любая npm-библиотека |
| Брокер из облака QC (`lean live --brokerage ...`) | свой класс `extends LeanBrokerage` на JS (контракт в разделе 5.2) |

---

## 7. Порядок работ

### Фаза 0 — фиксация и каркас
- Форк `QuantConnect/Lean`, тег `node-base` на коммите `b07eecfc0dfcb1cf375acface16fa080288327cb`. Все изменения — в ветке `node`, upstream не подтягивается.
- `dotnet workload install wasm-tools` (.NET 10 SDK), Node ≥ 20.
- Пустой проект `Lean.Node` (`browser-wasm`, `[JSExport] string Ping()`), `dotnet publish -c Release`, запуск `node lib/boot.mjs` → `pong`. Проверяется работа `dotnet.js` под Node в текущей версии SDK, `setModuleImports`, передача `byte[]` и `Date` в обе стороны, проброс исключений, запуск того же бандла внутри `worker_threads`.
- Критерий: интероп в обе стороны работает под Node на Linux, macOS, Windows из одного `runtime/`, в главном потоке и в воркере.

### Фаза 1 — ядро LEAN компилируется и линкуется в wasm
- Проект `Lean.Node` ссылается на Common, Algorithm, Algorithm.Framework, Indicators, Engine (+ Brokerages, Api, Algorithm.CSharp транзитивно), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues.
- Python убирается полностью:
  1. удаляются `Common/Python/`, `AlgorithmFactory/Python/`, `Algorithm.Python/`, `Research/`, `Common/Data/UniverseSelection/UniversePythonWrapper.cs`, Python-часть `Engine/Results/Analysis`, `Engine/DataFeeds/Enumerators/Factories/LiveCustomDataSubscriptionEnumeratorFactory.cs` (заменяется JS-вариантом в фазе 6);
  2. из ~110 файлов удаляются перегрузки с `PyObject`, `Py.GIL()`, `PythonUtil`, `PythonActivator`; из 969 generated-файлов снимается пустой `using Python.Runtime;` (sed);
  3. `PackageReference QuantConnect.pythonnet` удаляется из Common и Engine.
- `PublishTrimmed=false` на этой фазе (Composer и `Config` используют рефлексию по именам типов).
- Критерий: `dotnet publish -r browser-wasm` проходит без ошибок, рантайм в Node стартует, `typeof(QCAlgorithm)`, `typeof(Engine)`, `typeof(Brokerage)` резолвятся.

### Фаза 2 — бэктест C#-алгоритма под Node без потоков
- Правки LEAN: `Engine.cs` (синхронный MHDB, обход `Isolator`, без `Thread.Sleep`), `AlgorithmManager.cs` (`Begin / ProcessTimeSlice / End`), `BaseResultsHandler.cs` (`PumpOnce`), `Composer.cs`, `DataMonitor.cs`, `OS.cs`, `WeightedWorkScheduler.cs`.
- `NodeDataProvider`, `NodeObjectStore`, `NodeLogHandler`, `NodeResultHandler`, `NodeSetupHandler`, `[JSExport] init/runBacktest`.
- Метаданные `Data/` — в бандл через `WasmFilesToIncludeInFileSystem`; рыночные данные — с хоста по пути из `config.json` (`data-folder`).
- Тест: `BasicTemplateAlgorithm` (C#) на данных из `Data/` репозитория. Статистика сравнивается с `ExpectedStatistics` из `Algorithm.CSharp/BasicTemplateAlgorithm.cs`.
- Первый замер скорости и памяти: интерпретатор vs AOT, `EmccMaximumHeapSize=4GB`, `WasmEnableSIMD`.
- Критерий: статистика совпадает; 10 регрессионных C#-алгоритмов из `Algorithm.CSharp` дают ожидаемые `ExpectedStatistics`.

### Фаза 3 — мост JS ↔ C#
- `ObjectRegistry`, `Marshal`, `MemberResolver`, `[JSExport] call/get/set/construct/release`, `[JSImport] invokeCallback`.
- `AlgorithmJsWrapper`, `NodeSetupHandler.CreateAlgorithmInstance` → обёртка.
- `lib/lean.mjs`: boot, базовый `QCAlgorithm`, минимальный ручной набор прокси (QCAlgorithm, Slice, TradeBar, Symbol, Resolution, Portfolio, Securities) — до генератора.
- Тест: `BasicTemplate` на TS → та же статистика, что у C#/Python-оригинала.
- Критерий: хуки вызываются, колбэки (`schedule.on`, `consolidate`) работают, исключение в `onData` корректно завершает бэктест с runtime error.

### Фаза 4 — генератор API, `types.d.ts`, globalThis, camelCase
- `tools/ApiGen` → `api-manifest.json` + `types.d.ts` (с JSDoc из XML-доков).
- Прокси-классы строятся из манифеста; ручной набор из фазы 3 удаляется.
- `globals.mjs` + `declare global`.
- Обёртки duck-typing: `BaseJsWrapper<T>` и модели фреймворка, `JsIndicator`, `JsData`, `JsConsolidator`.
- Тест компиляции: `tsc --noEmit` на 20 портированных стратегиях; тест рантайма — те же стратегии дают ожидаемую статистику.
- Критерий: любой публичный член `QCAlgorithm` доступен из TS с типами; `tsc` ловит опечатки в именах и типах аргументов.

### Фаза 5 — корпус паритета Python → TS (бэктест)
- Портируются алгоритмы из `Algorithm.Python/` (приоритет — с C#-двойником и `ExpectedStatistics`): сначала 30 базовых (BasicTemplate*, индикаторы, консолидаторы, universe, framework-модели, custom data, options/futures), затем по мере надобности.
- Каждый порт — `tests/parity/<name>.ts` + ожидаемая статистика; раннер гоняет их в воркерах.
- Критерий: статистика совпадает с `ExpectedStatistics` оригинала; расхождения документируются (decimal→double, DataFrame-зависимый код).

### Фаза 6 — шаговый live-контур на C# (без внешнего брокера)
- Правки LEAN: `LiveSynchronizer.cs` (`TryGetTimeSlice`), `LiveTradingRealTimeHandler.cs` (`Tick`), `BaseDataExchange.cs` (`StepDataExchange`), `DefaultBrokerageMessageHandler.cs` (дедлайны).
- `NodeLiveDataFeed`, `NodeLiveSynchronizer`, `NodeLiveRealTimeHandler`, `NodeLiveResultHandler`, `NodeLiveSetupHandler`, `NodeApi`, `NodeBrokerageMessageHandler`, `[JSExport] liveStart/liveStep/liveStop/liveSetTime`, JS-вариант фабрики кастомных live-данных.
- `BrokerageJsWrapper` в части данных (`IDataQueueHandler` + `AggregationManager` + `pushTicks`) и `PaperBrokerage` как исполнение.
- Тест replay: JS-фид читает минутные данные из `Data/` и пушит их тиками/барами с `ManualTimeProvider`; стратегия `BasicTemplate` в live-контуре с `PaperBrokerage`.
- Критерий: сделки и итоговая статистика replay-прогона совпадают с бэктестом того же периода; scheduled events срабатывают по времени `ManualTimeProvider`; `liveStop` завершает алгоритм с `onEndOfAlgorithm`.

### Фаза 7 — брокер на JS
- Базовый класс `LeanBrokerage` (`lib/live.mjs`): `MessagePort`, батчинг тиков, `SyncBridge` (SAB + `Atomics` + `receiveMessageOnPort`), DTO и их сериализация (`OrderJsonConverter`, `Symbol.ID`), таблица символов сессии.
- `BrokerAdapter` в engine worker; `BrokerageJsWrapper` в части ордеров и аккаунта (`PlaceOrder/UpdateOrder/CancelOrder/GetCashBalance/GetAccountHoldings/GetOpenOrders/GetHistory/LookupSymbols`, все `emit*`).
- Топология: engine в `worker_threads`, брокер на главном потоке; однопоточный режим как опция; kill-switch на transport при падении воркера.
- `NodeLiveSetupHandler`: загрузка состояния и warm-up через `SyncBridge`; сверка открытых ордеров после `emitReconnected`.
- CLI `lean-node live ./strategy.ts --brokerage ./my-exchange.ts`, SIGINT → `liveStop`.
- Эталонная реализация брокера для тестов: paper-брокер на JS поверх реального публичного websocket-стрима котировок (любая биржа с открытым стримом), с имитацией REST-задержек, отказов и обрыва соединения.
- Критерий: стратегия в live получает тики в `onData` с задержкой не больше `live-step-interval`; `marketOrder` → `Submitted` → `Filled` через `emitOrderEvent`, портфель и `onOrderEvent` отражают сделку; обрыв websocket → `onBrokerageDisconnect`, восстановление → `onBrokerageReconnect` и сверка ордеров; таймаут переподключения останавливает алгоритм с runtime error; падение воркера → kill-switch на transport.

### Фаза 8 — дистрибутив
- `npm pack`; CLI `lean-node backtest|live|validate|types`; воркеры; `config.json` по умолчанию; сборка `runtime/` в CI на одном Linux-раннере (бандл платформонезависим).
- AOT-сборка как default, интерпретатор — как `--debug` (быстрый старт, отладка JS-части в Node inspector).
- Критерий: `npm install` + `npx lean-node backtest strategy.ts` и `npx lean-node live strategy.ts --brokerage my-exchange.ts` работают на чистых Linux/macOS/Windows без .NET SDK.

---

## 8. Риски и ограничения

- **Скорость.** Интерпретатор Mono на порядок медленнее JIT; AOT сокращает разрыв до кратного. Каждый вызов `this.xxx(...)` из TS — маршалинг на границе; горячие пути (`onData` на минутках с десятками символов) держать в C#-индикаторах/консолидаторах. Замер — в фазе 2, до вложений в мост.
- **Память.** Потолок 4 ГБ на wasm-экземпляр. Большие universe на минутках — несколько воркеров с разбиением, а не один процесс.
- **Однопоточность wasm.** Бэктест — один синхронный вызов, прогресс только синхронным колбэком. В live шаг движка и `onData` исполняются целиком, пока они идут — входящие события копятся в `MessagePort`: тики не теряются, но задерживаются; долгий `onData` или `this.history()` через `SyncBridge` увеличивают задержку реакции. Паузы GC Mono внутри wasm — stop-the-world, миллисекунды. Для HFT-сценариев это не подходит; для минутных/секундных стратегий — да.
- **Экспериментальные потоки .NET 10** (`WasmEnableThreads`) не используются как основа.
- **Синхронные запросы к брокеру.** `getCashBalance`/`getAccountHoldings`/`getOpenOrders`/`getHistory`/`lookupSymbols` блокируют engine worker на время ответа transport'а; в стартовой фазе это норма, в `onData` — осознанная цена. Transport обязан отвечать из зеркала состояния, не из сети, где это возможно.
- **Переподключения и состояние.** Зеркало состояния на transport — ответственность реализации брокера; движок сверяет открытые ордера после `emitReconnected`. Расхождения (fill, пришедший во время обрыва) должны прийти событиями `emitOrderEvent` после восстановления.
- **Точность.** `decimal` маршалится как `double`; для денежных сравнений в стратегии это float64. Если понадобится — отдельный строковый канал для `decimal`.
- **DataFrame.** `History` в Python возвращает pandas; в TS — массив баров/колонки. Прикладной код на pandas переписывается вручную.
- **Reflection.Emit** (fasterflect, CloneExtensions, protobuf-net) работает в интерпретаторе; под AOT динамический код интерпретируется. Trimming откладывается; размер бандла без тримминга — десятки МБ.
- **Globalization/таймзоны.** ICU и TZDB NodaTime увеличивают бандл; `InvariantGlobalization=true` требует проверки парсинга в LEAN (преимущественно `InvariantCulture`). `DateTime.UtcNow` в wasm берётся из JS-часов — для live это часы хоста.
- **Утечки handle'ов.** `FinalizationRegistry` недетерминирован; для долгих live-сессий — явный `dispose()` на тяжёлых объектах (результаты `history`) и счётчик живых handle'ов в диагностике.
- **Версии инструментов.** `dotnet.js` и формат ассетов меняются между мажорными версиями .NET; дистрибутив привязан к .NET 10 SDK конкретной patch-версии в `global.json`.

---

## 9. Структура репозитория (ветка `node` форка)

```
Lean/                       # форк, тег node-base = b07eecfc
  Common/ Algorithm/ Engine/ Brokerages/ ...   # ядро с точечными правками под wasm, без Python
  Lean.Node/                # C#-проект browser-wasm
    Bridge/ObjectRegistry.cs Marshal.cs MemberResolver.cs Exports.cs Imports.cs
    Wrappers/AlgorithmJsWrapper.cs BaseJsWrapper.cs <Model>JsWrapper.cs JsIndicator.cs JsData.cs JsConsolidator.cs
    Providers/NodeDataProvider.cs NodeObjectStore.cs NodeLogHandler.cs NodeResultHandler.cs NodeSetupHandler.cs NodeApi.cs
    Live/BrokerageJsWrapper.cs NodeLiveDataFeed.cs NodeLiveSynchronizer.cs NodeLiveRealTimeHandler.cs
         NodeLiveResultHandler.cs NodeLiveSetupHandler.cs NodeBrokerageMessageHandler.cs StepDataExchange.cs LiveExports.cs
    Lean.Node.csproj        # browser-wasm, WasmFilesToIncludeInFileSystem=Data/**
  tools/ApiGen/             # генератор types.d.ts + api-manifest.json
  node/                     # npm-пакет
    package.json
    lib/lean.mjs globals.mjs live.mjs
    types.d.ts live.d.ts api-manifest.json
    bin/lean-node.mjs
    runtime/                # артефакт dotnet publish (в git не хранится)
    tests/parity/*.ts       # порты Algorithm.Python с ожидаемой статистикой
    tests/live/replay.test.mjs mock-exchange.test.mjs
```