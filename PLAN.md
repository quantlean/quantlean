# LEAN → Node.js: план порта движка QuantConnect на wasm + Mono, TypeScript-стратегии, брокеры на JS, CLI по грамматике lean-cli

Дата: 2026-12-23. Основание: LEAN master, коммит `b07eecfc0dfcb1cf375acface16fa080288327cb` (2026-12-22), `net10.0`, `QuantConnect.pythonnet 2.0.72`; lean-cli master, коммит `fe67a7b` (2026-12-22) — только как спецификация аргументов; `@backtest-kit/cli` 24.2.0 — образец загрузчика.

Всё, что описано ниже — бэктест, research, optimize, live — исполняется на той машине, где запущена команда, обычными процессами Node. Внешних сервисов у дистрибутива нет; единственный сетевой контакт — биржа, к которой подключается JS-брокер пользователя по его ключам.

---

## 1. Цель и конечный результат

Цель: прикладной Python-код QuantConnect (стратегии, фреймворк-модели, кастомные индикаторы, кастомные данные) переносится на Node.js + TypeScript почти механически: `self` → `this`, `snake_case` → `camelCase`, остальное — тот же API LEAN. Работают оба режима: бэктест и live; брокеры и фиды в live пишутся на обычном JS (websocket, REST, любые npm-пакеты) и сами дёргают C#-движок при приходе данных и событий ордеров. Рабочий процесс и аргументы командной строки повторяют `lean-cli` (`lean backtest "My Project"`, `lean live deploy ...`, `lean create-project`, `lean init`, `lean config set`).

Конечный результат — npm-пакет `quantlean` (бинарь `quantlean`), который ставится `npm install -g` (из реестра или из тарбола) и работает на Linux/macOS/Windows без .NET SDK и без Docker. Состав пакета:

```
quantlean/
  runtime/                 # результат dotnet publish -r browser-wasm
    dotnet.js              # загрузчик рантайма (работает в Node ≥ 20)
    dotnet.native.wasm     # Mono-рантайм, собранный Emscripten
    dotnet.native.js
    dotnet.runtime.js
    *.wasm                 # managed-сборки QuantConnect.* в формате webcil
    data/                  # market-hours, symbol-properties и прочие метаданные LEAN (виртуальная ФС)
  lib/
    cli/                   # команды: backtest, live, research, optimize, report, create-project, init, config, data, logs, object-store, library, build
    loader/                # ClientLoader: Babel-транспиляция, eval с кастомным require, алиасы папок, .env, globals
    engine/                # boot wasm, прокси-классы, маршалинг, step-цикл, worker движка
    live/                  # LeanBrokerage (база для брокеров на JS), адаптер, SyncBridge, file-команды
    api-manifest.json      # описание типов/членов/перегрузок, сгенерировано из сборок
  types/
    globals.d.ts           # declare global { class QCAlgorithm ... } — camelCase, с JSDoc
    live.d.ts              # LeanBrokerage, DTO (OrderSnapshot, TickSnapshot, ...)
  sample-data/             # минимальный набор данных для quantlean init (SPY minute за несколько дней и т.п.)
  bin/quantlean.mjs
```

Проект пользователя (структура та же, что создаёт `lean create-project` в lean-cli, только язык — TypeScript):

```
My Project/
  main.ts                  # класс стратегии; импортов LEAN нет — всё в globalThis
  config.json              # {"algorithm-language": "TypeScript", "parameters": {...}, "description": "", "local-id": 1}
  research.ts              # аналог research.ipynb: скрипт с QuantBook
  tsconfig.json            # "types": ["quantlean/types/globals"]
  modules/                 # (опционально) my-exchange.brokerage.ts, my-feed.data.ts
  backtests/2026-12-23_14-55-00/   # результаты: <name>.json, <name>-order-events.json, log.txt, config
  live/2026-12-23_15-10-00/        # результаты live, command-*.json / result-*.json, pid
  optimizations/2026-12-23_16-00-00/
```

Стратегия — без единого импорта, как в Python QC после `from AlgorithmImports import *`, только глобалы ставит CLI:

```ts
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

Брокер пользователя — обычный JS-класс в `modules/my-exchange.brokerage.ts` (или npm-пакет), живёт на главном потоке Node, движок его не блокирует:

```ts
export default class MyExchange extends LeanBrokerage {
  static brokerageName = 'MyExchange';
  static options = [
    { name: 'my-exchange-api-key',    env: 'MY_EXCHANGE_API_KEY',    sensitive: true,  help: 'Your MyExchange API key' },
    { name: 'my-exchange-api-secret', env: 'MY_EXCHANGE_API_SECRET', sensitive: true,  help: 'Your MyExchange API secret' },
    { name: 'my-exchange-environment', choices: ['live', 'paper'], default: 'paper', help: 'Live or paper' },
  ];
  readonly name = 'MyExchange';
  readonly accountBaseCurrency = 'USDT';
  private ws!: WebSocket;

  async connect() {
    this.ws = new WebSocket('wss://...');
    this.ws.on('message', (raw) => {
      const t = parse(raw);
      this.emitTick({ symbol: t.symbol, time: t.ts, price: t.price, quantity: t.qty, tickType: TickType.Trade });
    });
    // приватный канал → this.emitOrderEvent({...}), this.emitAccountChanged({...})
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

Запуск:

```bash
quantlean init                                   # lean.json + data/ в текущей папке
quantlean create-project "My Project"            # main.ts, config.json, research.ts, tsconfig.json
quantlean backtest "My Project"                  # результаты в "My Project/backtests/<timestamp>/"
quantlean live deploy "My Project" --brokerage MyExchange --my-exchange-api-key ... --data-provider-live MyExchange
quantlean live stop "My Project"
quantlean research "My Project"                  # REPL с QuantBook и глобалами
quantlean optimize "My Project" --strategy "Grid Search" --target "Sharpe Ratio" --target-direction max --parameter period 10 50 5
quantlean report --backtest-results "My Project/backtests/2026-12-23_14-55-00/BasicTemplate.json"
```

Live-процесс живёт на этой же машине: `--detach` оставляет фоновый процесс с pid-файлом в `live/<ts>/`, `live stop` его гасит; systemd/pm2/Docker поверх — по желанию пользователя, CLI их не требует.

---

## 2. Техническая база: что доступно в .NET 10 и что нет

- Единственный поддерживаемый wasm-таргет в .NET 10 — `browser-wasm` (Mono-рантайм, скомпилированный Emscripten, workload `wasm-tools`). Несмотря на имя, `dotnet.js` определяет Node как хост и грузит ассеты через `fs`; это штатный сценарий (на нём гоняются тесты самого рантайма).
- WASI в .NET 10 нет: workload `wasi-experimental` удалён ещё из .NET 9 и в .NET 10 не вернулся. `node:wasi` как путь не рассматривается.
- JS-интероп: `System.Runtime.InteropServices.JavaScript` — атрибуты `[JSExport]` (JS вызывает C#) и `[JSImport]` (C# вызывает JS), только статические методы. Поддерживаемые типы: примитивы, `string`, `DateTime`, `byte[]`/`int[]`/`double[]`/`string[]`, `JSObject`, `Task`/`Task<T>`, делегаты `Action`/`Func`, `object` через `JSType.Any`, исключения в обе стороны. Вызовы синхронные в обе стороны; `Task<T>` из JS можно только `await`-ить в асинхронном C#, блокирующий `.Result` на единственном потоке — дедлок.
- Многопоточность: в .NET 10 остаётся экспериментальной (пакеты `Microsoft.NET.WebAssembly.Threading` 10.0.x и `Microsoft.NETCore.App.Runtime.Mono.multithread.browser-wasm`) с открытыми багами (например, `SynchronizationLockException` в `System.Threading.Timer` при `WasmEnableThreads=true`). Проект проектируется строго однопоточным внутри wasm; `new Thread(...).Start()` в однопоточном wasm бросает `PlatformNotSupportedException`. Параллелизм берётся из Node (`worker_threads`): один wasm-экземпляр на воркер.
- Сеть внутри wasm: `System.Net.Sockets` отсутствует, `HttpClient` работает поверх fetch, `ClientWebSocket` — поверх JS WebSocket. Весь сетевой код проекта — на стороне JS.
- Память: wasm32, потолок 4 ГБ на экземпляр (`EmccMaximumHeapSize`), memory64 в .NET 10 не поставляется.
- Режимы исполнения: интерпретатор Mono (по умолчанию) или AOT (`RunAOTCompilation=true`, в .NET 10 по умолчанию включён `WasmStripILAfterAOT`). Reflection.Emit и `Expression.Compile()` работают в интерпретаторе; под AOT динамически сгенерированный код исполняется интерпретатором (mixed mode).
- Нативного кода в ядре LEAN нет: ни одного `DllImport`/`NativeLibrary` в Common, Algorithm, Algorithm.Framework, Indicators, Engine, AlgorithmFactory, Configuration, Logging, Compression, Queues, Messaging, Brokerages, Api. Все NuGet-зависимости — managed: Accord 3.6, MathNet.Numerics 5, NodaTime 3, Newtonsoft.Json 13, QLNet, protobuf-net 3, fasterflect 3, CloneExtensions, DotNetZip, SharpZipLib, System.ComponentModel.Composition, Microsoft.IO.RecyclableMemoryStream, RestSharp, CsvHelper.

Вывод: сборка ядра LEAN в один кроссплатформенный wasm-бандл технически возможна; объём работы — снятие потоков и блокирующих ожиданий, замена дискового IO на хост-функции Node, транспорт брокеров на JS, сам JS-биндинг и CLI.

---

## 3. Инвентаризация LEAN: что именно мешает запуску в однопоточном wasm

Цифры по коммиту `b07eecfc` (без Tests, ToolBox). `Engine` ссылается на Brokerages, Api, Algorithm.CSharp, AlgorithmFactory, Algorithm, Compression, Configuration, Indicators, Common, Logging — все попадают в бандл.

**Бэктест-путь — потоки и блокировки:**
- `Engine/Engine.cs:77` — `Task.Run(StaticInitializations)` + `.Result` на строке 121 (MarketHoursDatabase); в однопоточном рантайме дедлок. Делается синхронным.
- `Engine/Engine.cs:352-384` — `Isolator.ExecuteWithTimeLimit(...)`: `Task.Factory.StartNew(codeBlock)` + `MonitorTask` с `Thread.Sleep` в цикле (`Common/Isolator.cs:70`). Дедлок. Обходится флагом: `codeBlock()` inline.
- `Engine/Engine.cs:444` — `Thread.Sleep` в цикле ожидания result handler'а. Убирается вместе с его потоком.
- `Engine/Results/BaseResultsHandler.cs:519` — `_updateRunner = new Thread(Run)`; `BacktestingResultHandler.Run` крутит `ExitEvent.WaitOne(50)`. Заменяется `PumpOnce()` из основного цикла.
- `Common/Util/WorkerThread.cs` — поток для `Isolator`; не создаётся.
- `Engine/DataFeeds/WorkScheduling/WeightedWorkScheduler.cs` — планировщик подкачки подписок в `FileSystemDataFeed`; нужен однопоточный режим.
- `Common/Data/DataMonitor.cs`, `Common/OS.cs` — фоновые мониторы; отключаются.
- `Thread.Sleep` всего 11 вхождений в ядре.

**Live-путь — потоки и блокировки (заменяются push-моделью):**
- `Engine/DataFeeds/LiveSynchronizer.cs:112` — `_newLiveDataEmitted.Wait()` без таймаута внутри `StreamData()`: главный цикл спит, пока producer-поток не положит данные. В wasm это блокирует event loop Node, и producer'а (websocket-колбэка) никогда не будет.
- `Engine/AlgorithmManager.cs:191` — `foreach (var timeSlice in Stream(...))`: тело цикла (строки 191–660) не вынесено в метод; внутри per-slice `realtime.ScanPastEvents(time)`, `transactions.ProcessSynchronousEvents()`, `results.ProcessSynchronousEvents()`, `realtime.SetTime(...)`. Рефакторинг в `Begin / ProcessTimeSlice / End`.
- `Engine/RealTime/LiveTradingRealTimeHandler.cs:140` — `_realTimeThread = new Thread(Run)`, цикл `while (!cancelled) { ScanPastEvents; Thread.Sleep }` (строка 177). Заменяется `Tick(utcNow)` из шага.
- `Engine/DataFeeds/BaseDataExchange.cs:147` — поток `ConsumeEnumerators()` для кастомных данных и universe в live; `LiveTradingDataFeed.GetBaseDataExchange()` — virtual (строка 192). Заменяется шаговой версией `PumpOnce()`.
- `Engine/DataFeeds/RealTimeScheduleEventService.cs`, `Common/RealTimeSynchronizedTimer.cs` — таймеры на потоках; заменяются JS-таймерами.
- `Engine/TransactionHandlers/BrokerageTransactionHandler.cs:299` — уже есть `OrderRequestProcessingPool.Synchronous` при `ConcurrencyEnabled=false`; `ticket.OrderSet.WaitOne(timeout)` (строка 421) в этом режиме возвращается сразу. Используется как есть.
- `Engine/Results/LiveTradingResultHandler.cs` — поток обновлений; заменяется `PumpOnce()`.
- `Common/Brokerages/DefaultBrokerageMessageHandler.cs:195` — `Task.Run` с задержкой для проверки переподключения; в однопоточном wasm таска не стартует. Заменяется дедлайном, проверяемым на каждом шаге.
- `Engine/Setup/BrokerageSetupHandler.cs` — при старте синхронно вызывает `brokerage.Connect()` (195), `GetCashBalance()` (379), `GetAccountHoldings()` (424), `GetOpenOrders()` (492) и историю для warm-up. Единственные места, где C# ждёт ответа брокера синхронно.
- `Brokerages/Brokerage.cs` — абстрактная база с реализацией событий (`OnOrderEvents`, `OnAccountChanged`, `OnMessage`, `OnOrderIdChanged`, `OnOptionPositionAssigned`, ...) — база для JS-обёртки. `IBrokerage` — 23 члена.
- `Engine/DataFeeds/AggregationManager.cs` — агрегатор тиков в бары по подпискам, чистый C#, используется всеми брокерами LEAN; переиспользуется.
- `Brokerages/Paper/PaperBrokerage.cs`, `Brokerages/Backtesting/BacktestingBrokerage.cs` — paper-исполнение на C#; компилируются в бандл и используются как `--brokerage "Paper Trading"`.
- Команды в live: LEAN умеет принимать команды файлами `command*.json` из рабочей папки (`FileCommandHandler`), lean-cli пишет `command-<id>.json` в папку запуска и ждёт `result-<id>.json` до 30 с. Протокол переиспользуется.

**Загрузка плагинов через MEF** — `Common/Util/Composer.cs`: сканирует каталог (`Directory.EnumerateFiles(..., "*.dll")`, `Assembly.LoadFrom`). В wasm сборок на диске нет. Заменяется явным списком `AssemblyCatalog`.

**Загрузка алгоритма** — `AlgorithmFactory/Loader.cs`: ветки `Language.Python` и `Language.CSharp` (`Assembly.LoadFrom`). Обе непригодны; `BacktestingSetupHandler.CreateAlgorithmInstance` — `virtual`, `BrokerageSetupHandler` наследует; переопределяется и возвращает JS-обёртку.

**Дисковый IO** — 32 места `File.*`/`FileStream`/`StreamReader` в Common+Engine (`MarketHoursDatabase`, `SymbolPropertiesDatabase`, `Config`, `LocalObjectStore`, `LeanDataWriter`). Рыночные данные читаются через `IDataProvider.Fetch(string key) → Stream` (`DefaultDataProvider`, поверх него `ZipDataCacheProvider`, `LocalDiskMapFileProvider`, `LocalDiskFactorFileProvider`) — подменяется без правок потребителей.

**pythonnet** — `using Python.Runtime;` в 1077 файлах Common, из них 969 — сгенерированные `Common/Data/Fundamental/Generated/*.cs` с неиспользуемым `using`. Реально используют `PyObject`/`Py.GIL`: ~110 файлов (Common/Python — 29, Common/Securities — 14, Common/Exceptions — 10, Algorithm — 17, Algorithm.Framework — 19, Indicators — 13, Engine — 2, AlgorithmFactory — 3, Common/Data/UniverseSelection — 7). Python не нужен и удаляется целиком.

**Корпус для проверки паритета**: 727 C#-алгоритмов в `Algorithm.CSharp/` с `ExpectedStatistics` и 458 Python-алгоритмов в `Algorithm.Python/`.

---

## 4. Архитектура: общий слой C# и биндинг

### 4.1. Проект `Lean.Node` (`RuntimeIdentifier=browser-wasm`, `OutputType=Exe`)

Ссылается на: Common, Algorithm, Algorithm.Framework, Indicators, Engine (и транзитивно Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues, плюс `RandomDataGenerator` из ToolBox (для `data generate`). Launcher, Research, остальной ToolBox, Optimizer, Report — не включаются.

Компоненты:

- **`ObjectRegistry`** — таблица `int handle → object` со свободным списком и счётчиком ссылок. Любой managed-объект, уходящий в JS, получает handle; JS хранит только число. Handle'ы валидны только в потоке, где живёт wasm-экземпляр.
- **`Marshal`** — преобразование значений на границе. В JS уходят: `bool/int/long/double/decimal` → `number` (decimal через `double`), `string`, `DateTime` → `number` (мс Unix UTC, JS оборачивает в `Date`), `TimeSpan` → `number` (мс), enum → `number`, `null`, массивы примитивов → typed arrays, всё остальное → `{h: handle, t: typeId}`. Из JS приходят: примитивы, `Date`, `{h}`-ссылки, функции как `JSObject` (оборачиваются в `Action<T>`/`Func<T,R>` с вызовом через `[JSImport] invokeCallback`), классы-типы как `{t: typeId}` (generic-вызовы вроде `history(TradeBar, ...)`).
- **`MemberResolver`** — по `(typeId, camelCaseName, arity, runtime-типы аргументов)` выбирает перегрузку (аналог `MethodBinder` в pythonnet). Имя приводится `camelCase → PascalCase`; коллизии задаются в манифесте явно. Результат кэшируется.
- **`[JSExport]` точки входа** (статические): `init(configJson)`, `call(h, member, args)`, `get(h, member)`, `set(h, member, value)`, `construct(typeId, args)`, `release(h)`, `getStatic(typeId, member)`, `enumValues(typeId)`, `createAlgorithm(jsInstance)`, `runBacktest() → resultJson`, `createQuantBook()`; для live — `liveStart()`, `liveStep(utcNowMs)`, `liveStop()`, `liveSetTime(ms)`, `pushTicks(batch)`, `pushBar(...)`, `emitOrderEvent(...)`, `emitOrderIdChanged(...)`, `emitAccountChanged(...)`, `emitMessage(...)`, `emitDisconnected()`, `emitReconnected()`, `emitOptionAssignment(...)`, `emitDelisting(...)`, `emitNewBrokerageOrder(...)`, `emitCommand(json) → resultJson`; для генератора данных — `generateData(configJson)`. Аргументы и результат — `object`/`object[]` с `JSType.Any`; JSON только как запасной вариант.
- **`[JSImport]` хост-функции** (модуль `lean-host`): `readFile(path) → byte[]`, `exists(path) → bool`, `writeFile(path, bytes)`, `listDir(path) → string[]`, `log(level, message)`, `invokeCallback(fn, args) → any`, `progress(pct, message)`; для брокера — `brokerPlaceOrder(orderJson) → bool`, `brokerUpdateOrder`, `brokerCancelOrder`, `brokerIsConnected`, `brokerSubscribe(symbolId, tickType)`, `brokerUnsubscribe`, `brokerGetCashBalance() → json`, `brokerGetAccountHoldings() → json`, `brokerGetOpenOrders() → json`, `brokerGetHistory(requestJson) → json`, `brokerLookupSymbols(requestJson) → json`, `brokerDisconnect()`.
- **`AlgorithmJsWrapper : IAlgorithm`** — зеркало `AlgorithmPythonWrapper` (1343 строки). Внутри: managed-экземпляр `QCAlgorithm` и `JSObject` пользовательского экземпляра. При создании проверяется, какие хуки определены в JS-классе; определённые — вызываются через JS, остальные члены `IAlgorithm` (80 членов) делегируются managed-базе. Хуки: `initialize`, `onData`, `onOrderEvent`, `onEndOfDay`, `onEndOfAlgorithm`, `onSecuritiesChanged`, `onMarginCall`, `onMarginCallWarning`, `onWarmupFinished`, `onSplits`, `onDividends`, `onDelistings`, `onSymbolChangedEvents`, `onBrokerageMessage`, `onBrokerageDisconnect`, `onBrokerageReconnect`, `onFrameworkData`, `onFrameworkSecuritiesChanged`, `onAssignmentOrderEvent`, `onCommand`.
- **Обёртки для duck-typing** — по образцу `BasePythonWrapper<T>`: `AlphaModelJsWrapper`, `PortfolioConstructionModelJsWrapper`, `RiskManagementModelJsWrapper`, `ExecutionModelJsWrapper`, `UniverseSelectionModelJsWrapper`, `FeeModelJsWrapper`, `SlippageModelJsWrapper`, `FillModelJsWrapper`, `BuyingPowerModelJsWrapper`, `SecurityInitializerJsWrapper`, `JsIndicator`, `JsData` (`getSource`/`reader` вызываются из C#), `JsConsolidator`. База `BaseJsWrapper<TInterface>`: валидация членов, кэш, исключения.
- **`NodeDataProvider : IDataProvider`** — `Fetch(key)` → `readFile` → `MemoryStream`; `ZipDataCacheProvider`, map/factor-провайдеры работают поверх без изменений. **`NodeObjectStore : IObjectStore`** — через `readFile`/`writeFile`/`listDir` в `storage/` рабочей области.
- **`NodeResultHandler : BacktestingResultHandler`**, **`NodeLiveResultHandler : LiveTradingResultHandler`** — без фонового потока: `PumpOnce()` из главного цикла/шага; результат пишется в выходную папку в формате LEAN (`<name>.json`, `<name>-order-events.json`, `log.txt`), в live — статистика в JS событием `status`.
- **`NodeSetupHandler : BacktestingSetupHandler`**, **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `CreateAlgorithmInstance` → `AlgorithmJsWrapper`; live-вариант создаёт `BrokerageJsWrapper` или `PaperBrokerage`; `IApi` → `NodeApi` (заглушка интерфейса, все методы — no-op).
- **`NodeLogHandler : ILogHandler`** — в `log` хоста. **`Program.Main`** — пустой; инициализация через `init(configJson)`: `Config.Reset()` + `MergeCommandLineArgumentsWithConfiguration` (ключи `lean.json` LEAN как есть), `Composer`, `Globals`, `Log.LogHandler`, `BacktestNodePacket`/`LiveNodePacket` без `JobQueue`.

Правки самого LEAN (минимальные, в форке, под `#if BROWSER` или `OperatingSystem.IsBrowser()`):
1. `Engine.cs`: синхронная загрузка MHDB; обход `Isolator`; ожидание результатов без `Thread.Sleep`.
2. `AlgorithmManager.cs`: `Run` → `Begin(...)`, `ProcessTimeSlice(TimeSlice)`, `End()`; `Run` = `Begin; foreach Process; End`.
3. `BaseResultsHandler.cs`: не стартовать `_updateRunner`, публичный `PumpOnce()`.
4. `LiveSynchronizer.cs`: `TryGetTimeSlice(utcNow, out TimeSlice)` без `Wait()`.
5. `LiveTradingRealTimeHandler.cs`: без `_realTimeThread`; публичный `Tick(utcNow)`.
6. `BaseDataExchange.cs`: `ConsumeEnumerators()` → `protected`; наследник `StepDataExchange` с `PumpOnce()`.
7. `DefaultBrokerageMessageHandler.cs`: дедлайн вместо `Task.Run`, `CheckDeadlines(utcNow)`.
8. `Composer.cs`: конструктор с явным списком сборок.
9. `DataMonitor.cs`, `OS.cs`: не стартовать потоки.
10. `WeightedWorkScheduler.cs`: однопоточный режим.
11. `File.*` в MHDB/SPDB и т.п.: метаданные кладутся в виртуальную ФС через `WasmFilesToIncludeInFileSystem`, `Globals.DataFolder` указывает в VFS; рыночные данные — через `NodeDataProvider` с хост-путями из `lean.json` (`data-folder`).

### 4.2. Генератор `types/globals.d.ts` и манифеста (`tools/ApiGen`, .NET-консольное приложение на этапе сборки)

Аналог `quantconnect-stubs-generator`. Рефлексия по `QuantConnect.*.dll` + XML-документация:
- Типы: публичные классы, интерфейсы, enum'ы, структуры из `QuantConnect.*`, плюс типы BCL в сигнатурах (`DateTime` → `Date`, `TimeSpan` → обёртка, `IEnumerable<T>` → `Iterable<T>`, `Dictionary<K,V>` → обёртка с `get/has/keys`, числовые → `number`, `Func/Action` → функциональные типы).
- Члены → `camelCase` (методы, свойства, поля, события). Имена типов и enum-членов — `PascalCase` (`Resolution.Minute`, `OrderType.MarketOnOpen`); переключается опцией генератора.
- Перегрузки → TS overload signatures; generic-методы (`History<T>`) → первый параметр `type: Constructor<T>`.
- Исключаются `[Obsolete]` (опционально с `@deprecated`) и `[JsHidden]`.
- XML `<summary>`/`<param>` → JSDoc.
- Выход: `types/globals.d.ts` (всё внутри `declare global { ... }`, плюс неймспейс-объект `Lean` с теми же именами) и `api-manifest.json` (typeId, имя, члены, перегрузки с типами параметров, флаги static/property/enum, список имён для `globalThis`). Контракт брокера (`LeanBrokerage`, DTO) описывается вручную в `types/live.d.ts`.

---

## 5. Загрузчик точки входа и глобалы (по образцу `@backtest-kit/cli`)

Принцип тот же, что в `@backtest-kit/cli` 24.2.0: CLI — единственный владелец рантайма; прикладной код ничего не импортирует из библиотеки, а получает её через `globalThis`, которую CLI заполняет до исполнения точки входа. В `@backtest-kit/cli` это реализовано так: `globalThis.BacktestKit = ...` + `overrideModule('backtest-kit', BacktestKit)` (подмена в `Module._cache` и хук `Module._resolveFilename`), а точка входа читается с диска, транспилируется Babel (`preset-env` + `preset-typescript`, плагин `transform-modules-umd` с картой `globals`) и исполняется через `eval` в функции с собственным `require`-прокси (`CREATE_BASE_REQUIRE_FN`): известные пакеты → глобалы, `./`/`../` → рекурсивная загрузка дочерним `ClientLoader`, bare-имя, совпадающее с папкой верхнего уровня проекта → алиас папки, остальное → `createRequire` из `node_modules`. Перед загрузкой `ResolveService` делает `process.chdir` в папку точки входа и грузит `.env` (корень, затем папка стратегии, с override). Это переносится один в один, с заменой предметной области.

### 5.1. Что ставится в `globalThis` до исполнения кода пользователя

- Все классы, интерфейсы-маркеры и enum'ы из `api-manifest.json`: `QCAlgorithm`, `QuantBook`, `Slice`, `TradeBar`, `QuoteBar`, `Tick`, `Symbol`, `Resolution`, `Market`, `SecurityType`, `OrderType`, `OrderStatus`, `TickType`, `Field`, `TimeSpan`, индикаторы (`SimpleMovingAverage`, ...), фреймворк (`AlphaModel`, `PortfolioConstructionModel`, ...), `JsIndicator`, `JsData`, `LeanBrokerage` и т.д. — ровно то, что в Python даёт `from AlgorithmImports import *`.
- Неймспейс-объект `globalThis.Lean` с теми же именами — для кода, который не хочет полагаться на голые глобалы.
- `overrideModule('quantlean', Lean)` — если прикладной код или его зависимость из `node_modules` всё же делает `require('quantlean')`, он получает тот же единственный экземпляр, а не второй рантайм.
- Проверка в конструкторе `QCAlgorithm`: если глобалы не инициализированы (код запущен не через CLI) — понятная ошибка «run it with quantlean».

### 5.2. ClientLoader

- Вход: абсолютный путь точки входа и базовая папка. Читает файл, транспилирует Babel (`preset-env` + `preset-typescript`, `tsx` → `+ react`), модули → CommonJS, исполняет `eval` в функции с `require`, `module`, `exports`, `__filename`, `__dirname`.
- `require`-прокси по порядку: таблица алиасов из `config/alias.config` → `'quantlean'`/`'lean'`/`'AlgorithmImports'` → глобалы → `./`/`../` → дочерний загрузчик (кэш по абсолютному пути, детект циклов) → имя папки верхнего уровня проекта или рабочей области (кроме `backtests`, `live`, `optimizations`, `modules`, `config`, `node_modules`, `data`, `storage`) → алиас папки, `index.ts|tsx|mjs|cjs|js|json` → остальное → `createRequire(<папка проекта>)`.
- Форматы точки входа: `.ts`, `.tsx`, `.mjs`, `.cjs`, `.js`, `.json`. Babel-путь — основной, единый для всех форматов, с source map для стеков ошибок.
- Определение класса стратегии (аналог `algorithm-type-name` в lean-cli, где для Python берётся имя файла, для C# — регексп `class X : QCAlgorithm`): из `module.exports` берётся `default`, иначе единственный экспорт, наследующий `globalThis.QCAlgorithm`; если экспортов несколько — ключ `algorithm-type-name` в `lean.json` или `config.json` проекта; если экспортов нет — регексп `class\s+(\w+)\s+extends\s+QCAlgorithm` по исходнику и ошибка с подсказкой «export the class».
- Модули проекта (аналог `modules/<mode>.module` в `@backtest-kit/cli`): `modules/<name>.brokerage.ts` — брокер, `modules/<name>.data.ts` — провайдер данных (live-фид и/или историческая загрузка); грузятся тем же `ClientLoader`, на главном потоке, с «лёгкими» глобалами (enum'ы и DTO-хелперы без wasm).
- Конфиги рабочей области (аналог `config/*.config` в `@backtest-kit/cli`, порядок тот же): `config/setup.config.ts` (side-effect, одноразовая инициализация), `config/loader.config.ts` (экспортирует async-функцию, CLI её `await`-ит до стратегии — ожидание БД, прогрев), `config/alias.config.ts` (подмена модулей по имени; `default` — объект или async-фабрика). Все опциональны; ищутся в папке проекта, затем в рабочей области (где `lean.json`).
- `.env`: рабочая область (`lean.json` рядом), затем папка проекта с override — как `ResolveService.attachJavascript`.
- `process.chdir(<папка проекта>)` перед исполнением; относительные пути в стратегии резолвятся от проекта.

### 5.3. Где исполняется код

- **Бэктест**: CLI-процесс спавнит `worker_threads`-воркер; воркер поднимает wasm, ставит глобалы, грузит точку входа через `ClientLoader`, запускает `runBacktest`, пишет результаты, отдаёт прогресс в главный поток. Несколько бэктестов (`optimize`) — пул воркеров, один wasm-экземпляр на воркер.
- **Live**: engine-воркер (wasm + стратегия + адаптер брокера), главный поток — брокер из `modules/<name>.brokerage.ts` (или `Paper Trading` на C# с JS-фидом), файловые команды, kill-switch. Всё в одном процессе `node` на этой машине; `--detach` — тот же процесс, отсоединённый от терминала.
- **Research**: главный поток, Node REPL с теми же глобалами и `QuantBook`; `research.ts` проекта исполняется `ClientLoader`-ом как скрипт (`quantlean research "My Project" --script`).
- `--debug inspector`: воркер стартует с `--inspect-brk`; стратегия отлаживается штатным Node inspector (VS Code `launch.json` создаёт `create-project`).

### 5.4. Типы в проекте

`tsconfig.json` из `create-project`: `"types": ["quantlean/types/globals", "quantlean/types/live"]`, `"moduleResolution": "bundler"`, `paths` для алиасов папок (как в README `@backtest-kit/cli`). Проверка типов — обычный `tsc --noEmit` проекта.

---

## 6. CLI `quantlean`: команды и аргументы по lean-cli

Грамматика, имена команд и опций повторяют lean-cli (click): позиционный `PROJECT` — папка (исполняется `main.ts`) или файл; общие опции у каждой команды — `--lean-config FILE` (ближайший `lean.json` вверх по дереву), `--verbose`, `--help`. Выходные папки: `PROJECT/backtests/<yyyy-MM-dd_HH-mm-ss>/`, `PROJECT/live/<...>/`, `PROJECT/optimizations/<...>/` (формат имени — `OUTPUT_DIRECTORY_NAME_FORMAT` lean-cli). Рабочая область: `lean.json` (тот же формат, что `Launcher/config.json` LEAN; читается C#-`Config` как есть), `data/` (`data-folder`), `storage/` (object store). Пользовательские настройки CLI — `~/.quantlean/config` (аналог `~/.lean/config`). Опции Docker-образа (`--image`, `--update`, `--no-update`, `--extra-docker-config`, `--python-venv`, `--release`) в quantlean не существуют — образа нет, движок внутри пакета.

| Команда | Опции |
|---|---|
| `quantlean init` | `-l/--language [typescript]`; создаёт `lean.json` и `data/` с образцами из `sample-data/` пакета |
| `quantlean create-project NAME` (= `project-create`) | `-l/--language [typescript]`; создаёт `main.ts`, `config.json`, `research.ts`, `tsconfig.json`, `.vscode/launch.json` |
| `quantlean delete-project PROJECT` (= `project-delete`) | — |
| `quantlean backtest PROJECT` | `--output DIR`, `-d/--detach` (фоновый процесс, pid в выходной папке), `--debug [inspector\|local-platform]`, `--parameter K V` (многократно), `--backtest-name TEXT`, `--data-provider-historical NAME` (`Local` по умолчанию = `data/`; иначе имя `modules/<name>.data.ts`) |
| `quantlean live deploy PROJECT` | `--environment TEXT` (из `environments` в `lean.json`), `--brokerage NAME` (`Paper Trading` или `brokerageName` JS-брокера), `--data-provider-live NAME`, `--data-provider-historical NAME`, `--output DIR`, `-d/--detach`, `--live-cash-balance CUR:AMT,...`, `--live-holdings sym:id:qty:avg,...`, `--show-secrets`; опции конкретного брокера (`--my-exchange-api-key` …) объявляет сам модуль брокера через `static options` — CLI регистрирует их динамически с теми же правилами, что lean-cli: флаг → переменная окружения → `lean.json` → интерактивный запрос (в неинтерактивном режиме — ошибка) |
| `quantlean live stop PROJECT` | — ; `command-<id>.json` с `QuitCommand` в последнюю `PROJECT/live/<ts>/`, ожидание `result-<id>.json` до 30 с |
| `quantlean live liquidate PROJECT` | `--ticker`, `--market`, `--security-type` |
| `quantlean live submit-order PROJECT` | `--ticker`, `--market`, `--security-type`, `--order-type`, `--quantity`, `--limit-price`, `--stop-price`, `--tag` |
| `quantlean live cancel-order PROJECT` | `--order-id` |
| `quantlean live update-order PROJECT` | `--order-id`, `--quantity`, `--limit-price`, `--stop-price`, `--tag` |
| `quantlean live add-security PROJECT` | `--ticker`, `--market`, `--security-type`, `--resolution`, `--fill-data-forward`, `--leverage`, `--extended-market-hours` |
| `quantlean live command PROJECT` | `--data JSON` (`$type` + поля, как в lean-cli) |
| `quantlean research PROJECT` | Node REPL с глобалами и `QuantBook`; `--script` исполняет `research.ts`; `--port`, `--no-open` принимаются и игнорируются с предупреждением (Jupyter-ядро на tslab — возможное расширение, не в объёме) |
| `quantlean optimize PROJECT` | `--optimizer-config FILE` (формат `Optimizer.Launcher/config.json`), `--strategy [Grid Search\|Euler Search]`, `--target TEXT`, `--target-direction [min\|max]`, `--parameter NAME MIN MAX STEP` (многократно), `--constraint "stat op value"` (многократно), `--estimate`, `--max-concurrent-backtests N`, `--output DIR`, `-d/--detach`; оркестрация — пул воркеров на JS, стратегии перебора — порт `QuantConnect.Optimizer` (Grid/Euler) на TS |
| `quantlean report` | `--backtest-results FILE`, `--live-results FILE`, `--report-destination FILE`, `--strategy-name`, `--strategy-version`, `--strategy-description`, `--css FILE`, `--html FILE`, `--overwrite`, `--pdf`; HTML строится на JS из результата LEAN (`QuantConnect.Report` завязан на Python-графики и не портируется) |
| `quantlean logs` | `--backtest` / `--live` / `--optimization`, `--project DIR` → печать `log.txt` последнего запуска |
| `quantlean config get KEY` / `set KEY VALUE` / `unset KEY` / `list` | ключи: `default-language` (`typescript`), `engine-runtime` (путь к своему `runtime/`), `file-permissions`, `default-output-folder` |
| `quantlean object-store get/set/list/ls/delete/properties` | работает с `storage/` рабочей области (формат `LocalObjectStore`) |
| `quantlean library add PROJECT NAME` / `remove PROJECT NAME` | `--version`, `--no-local`; npm-пакет в `package.json` проекта + `npm install` |
| `quantlean data generate` | `--start yyyyMMdd`, `--end`, `--symbol-count`, `--tickers`, `--security-type`, `--resolution`, `--data-density`, `--include-coarse`, `--market`, `--quote-trade-ratio`, `--random-seed`, `--ipo-percentage`, `--rename-percentage`, `--splits-percentage`, `--dividends-percentage`, `--dividend-every-quarter-percentage`, `--option-price-engine`, `--volatility-model-resolution`, `--chain-symbol-count`; исполняет `RandomDataGenerator` LEAN в wasm |
| `quantlean data download` | `--data-provider-historical NAME` (`modules/<name>.data.ts` с `getHistory`), `--dataset`, `--data-type`, `--ticker`, `--resolution`, `--security-type`, `--start`, `--end`, `--overwrite`, `-y/--yes`; пишет zip в формате LEAN в `data/` |
| `quantlean build` | собирает `runtime/` из форка локальным .NET SDK (`dotnet publish` + `ApiGen`); результат подставляется через `config set engine-runtime` |

Поведение, которое сохраняется ради совместимости рабочего процесса: `--lean-config` и поиск ближайшего `lean.json`; `config.json` проекта с `parameters` (попадают в `Config["parameters"]`, доступны как `this.getParameter('period')`), `description`, `local-id`; `algorithm-type-name`/`algorithm-location`/`algorithm-language: "TypeScript"` выставляются CLI в конфиг движка перед `init`; `environments` в `lean.json` с ключами `live-mode`, `brokerage`, `data-queue-handler`, `history-provider` — та же семантика, значения — имена JS-модулей или `PaperBrokerage`.

---

## 7. Архитектура live: брокер на JS, движок на C# по шагам

### 7.1. Модель потоков в Node

```
главный поток (transport)                       engine worker (worker_threads)
┌──────────────────────────────┐                ┌──────────────────────────────────────┐
│ modules/my-exchange.         │  MessagePort   │ dotnet.js + Lean.Node.wasm           │
│   brokerage.ts (LeanBrokerage)│ ──events────▶  │ BrokerAdapter (JS-половина обёртки)  │
│  websocket / REST / reconnect│ ◀──commands──  │ main.ts стратегии (через ClientLoader)│
│  state mirror: cash,         │                │ step-цикл: setInterval + onData      │
│  holdings, open orders       │  SyncBridge    │                                      │
│  command-*.json watcher      │ ◀─SAB/Atomics─▶│ C#: BrokerageJsWrapper, движок       │
│  kill-switch при падении     │                │                                      │
└──────────────────────────────┘                └──────────────────────────────────────┘
```

Оба потока — один процесс `node` на этой машине.

- **Transport (главный поток)**: экземпляр брокера пользователя. Держит соединения, переподключается, ведёт зеркало состояния (баланс, позиции, открытые ордера), чтобы отвечать движку без сети. Следит за `command-*.json` в папке запуска и пересылает команды в движок, пишет `result-*.json`. Если engine-воркер упал — transport жив и выполняет kill-switch (отмена открытых ордеров / уведомление), настраивается.
- **Engine worker**: wasm-рантайм, глобалы, стратегия, `BrokerAdapter` — JS-прослойка: события из `MessagePort` → `[JSExport]` C#; `[JSImport]`-вызовы C# → команды transport'у.
- **События transport → engine**: `tick`, `bar`, `orderEvent`, `orderIdChanged`, `accountChanged`, `message`, `disconnected`, `reconnected`, `optionAssignment`, `delisting`, `newBrokerageOrder`, `command`. Тики батчатся: один `postMessage` на пачку, payload — `Float64Array` (`timeMs, symbolIdx, price, qty, bid, bidSize, ask, askSize, flags`) + таблица символов сессии.
- **Команды engine → transport**: `placeOrder`, `updateOrder`, `cancelOrder`, `subscribe`, `unsubscribe`, `disconnect`. Fire-and-forget: C# `PlaceOrder` возвращает `true` («принят к отправке»), результат приходит событием `orderEvent` (`Submitted`/`Invalid`/`Filled`) — так ведут себя асинхронные брокеры в самом LEAN.
- **SyncBridge**: `SharedArrayBuffer` + `Atomics.wait`/`Atomics.notify` + `receiveMessageOnPort` (паттерн `synckit`). Только для вызовов, где C# по контракту LEAN ждёт синхронно: `getCashBalance`, `getAccountHoldings`, `getOpenOrders` (старт и сверка после переподключения), `getHistory` (warm-up и `this.history()` из стратегии), `lookupSymbols`, `isConnected`. Transport отвечает из зеркала или через REST; engine в это время стоит.
- **Однопоточный режим** (ключ `lean.json` `node-single-thread: true`): брокер и движок в одном потоке, без SAB — когда все синхронные ответы есть без сети (зеркало заполнено до `liveStart`, история из `data/`). Для отладки и paper.

### 7.2. Контракт брокера на TS (`LeanBrokerage`)

```ts
abstract class LeanBrokerage {
  static brokerageName: string;                       // значение для --brokerage
  static options?: BrokerageOption[];                 // → флаги CLI, env, ключи lean.json
  constructor(settings: Record<string, string>) {}    // значения options
  abstract readonly name: string;
  abstract readonly accountBaseCurrency: string;
  abstract connect(): Promise<void>;                  // до старта движка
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

  // push в движок (реализованы в базе)
  protected emitTick(t: TickSnapshot): void;
  protected emitBar(b: BarSnapshot): void;
  protected emitOrderEvent(e: OrderEventSnapshot): void;   // orderId, brokerIds, status, fillPrice, fillQuantity, fee, feeCurrency, message, time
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

Провайдер данных (`modules/<name>.data.ts`, `--data-provider-live`/`--data-provider-historical`/`data download`) — тот же базовый класс без методов ордеров: `LeanDataProvider` с `subscribe/unsubscribe/emitTick/emitBar/getHistory/lookupSymbols`. Один модуль может экспортировать класс, реализующий и то и другое (как брокеры LEAN, реализующие `IDataQueueHandler` + `IHistoryProvider`).

DTO — плоские JSON-объекты (handle'ы C# не пересекают границу потоков): `SymbolSnapshot { value, id, market, securityType }` (`id` — `Symbol.ID.ToString()`, восстановление на C# через `SymbolCache`/`Symbol.Create`), `OrderSnapshot` — сериализация `Order` штатным `OrderJsonConverter` LEAN, `TickSnapshot`, `BarSnapshot`, `CashAmount`, `HoldingSnapshot`, `HistoryRequest`. База `LeanBrokerage` отвечает за транспорт в воркер (`MessagePort`, батчинг тиков, обработка `SyncBridge`-запросов).

### 7.3. C#-сторона live

- **`BrokerageJsWrapper : Brokerage, IDataQueueHandler, IDataQueueUniverseProvider`** — абстрактные методы `Brokerage` → `[JSImport] broker*`; `IDataQueueHandler.Subscribe(config, handler)` → `AggregationManager.Add(config, handler)` + `brokerSubscribe`; `[JSExport] pushTicks(batch)` → `new Tick(...)` → `AggregationManager.Update(tick)` → флаг «есть новые данные»; `[JSExport] emitOrderEvent(...)` → `Order` по id из `algorithm.Transactions` → `OrderEvent` → `OnOrderEvents` базы → `BrokerageTransactionHandler.HandleOrderEvents` → применяется в `ProcessSynchronousEvents` на ближайшем шаге; остальные `emit*` → `On*` базы `Brokerage`.
- **`NodeLiveDataFeed : LiveTradingDataFeed`** — `GetDataQueueHandler()` → `BrokerageJsWrapper`/`DataProviderJsWrapper`; `GetBaseDataExchange()` → `StepDataExchange`.
- **`NodeLiveSynchronizer`** — `TryGetTimeSlice(utcNow, out slice)` без блокировок: слайс собирается, если пришли данные или истёк `live-step-interval`.
- **`NodeLiveRealTimeHandler : LiveTradingRealTimeHandler`** — без потока, `Tick(utcNow)`.
- **`NodeLiveResultHandler : LiveTradingResultHandler`** — без потока, `PumpOnce()`, статистика в JS событием `status`.
- **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `BrokerageJsWrapper` или `PaperBrokerage` (`--brokerage "Paper Trading"`); `Connect()` считается выполненным (JS подключился до `liveStart`); баланс/позиции/ордера/warm-up — через `SyncBridge`; `--live-cash-balance`/`--live-holdings` → как в lean-cli, в конфиг `live-cash-balance`/`live-holdings`.
- **`BrokerageTransactionHandler`** — `ConcurrencyEnabled=false` → `OrderRequestProcessingPool.Synchronous`; без правок.
- **`NodeBrokerageMessageHandler : DefaultBrokerageMessageHandler`** — дедлайн переподключения, проверка на шаге.
- **Команды** — `[JSExport] emitCommand(json)` → `BaseCommandHandler` LEAN (те же `$type`: `LiquidateCommand`, `OrderCommand`, `AddSecurityCommand`, `CancelOrderCommand`, `UpdateOrderCommand`, `QuitCommand`, пользовательские `onCommand`) → результат в `result-<id>.json`.
- **`TimeProvider`** — `RealTimeProvider` (`DateTime.UtcNow` из JS-часов); для replay — `ManualTimeProvider`, время задаёт JS (`liveSetTime(ms)`): прогон live-контура на исторических данных и сверка с бэктестом.

### 7.4. Шаг движка (`[JSExport] liveStep(utcNowMs)`)

Вызывается из engine-воркера по `setInterval` с `live-step-interval` (по умолчанию 250 мс) и, при `step-on-data=true`, сразу после `pushTicks`. Внутри одного шага:
1. `realtime.Tick(utcNow)` — scheduled events, смена торгового дня, market hours.
2. `customExchange.PumpOnce()` — кастомные данные и universe.
3. `brokerageMessageHandler.CheckDeadlines(utcNow)`.
4. `if (synchronizer.TryGetTimeSlice(utcNow, out slice)) algorithmManager.ProcessTimeSlice(slice)` — внутри штатно `onData`, `ProcessSynchronousEvents` транзакций, `results.ProcessSynchronousEvents`, `realtime.SetTime`.
5. `results.PumpOnce()`.
6. Возврат в event loop. Пока шаг идёт, события копятся в `MessagePort`; тики не теряются, а задерживаются.

Остановка: `quantlean live stop` → `command-<id>.json` с `QuitCommand` → `liveStop()` → `algorithmManager.SetStatus(Stopped)` → `End()` (`onEndOfAlgorithm`, финальный `PumpOnce`) → `brokerDisconnect()`; SIGINT в неотсоединённом режиме делает то же.

---

## 8. Правила переноса прикладного Python-кода на TypeScript

| Python (LEAN PEP8 API) | TypeScript (quantlean) |
|---|---|
| `from AlgorithmImports import *` | ничего: глобалы ставит CLI |
| `class MyAlgo(QCAlgorithm):` | `export class MyAlgo extends QCAlgorithm {` |
| `self.add_equity("SPY", Resolution.MINUTE)` | `this.addEquity('SPY', Resolution.Minute)` |
| `def on_data(self, data: Slice):` | `onData(data: Slice) {` |
| `data[symbol]`, `data.bars[symbol]` | `data.get(symbol)`, `data.bars.get(symbol)` |
| `data.contains_key(symbol)` | `data.has(symbol)` |
| `self.portfolio.invested` | `this.portfolio.invested` |
| `self.schedule.on(self.date_rules.every_day(), self.time_rules.at(9, 30), self.rebalance)` | `this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(9, 30), () => this.rebalance())` |
| `self.history(symbol, 10, Resolution.DAILY)` → `DataFrame` | `this.history(symbol, 10, Resolution.Daily)` → `TradeBar[]` (DataFrame не портируется; `toColumns()` → `{time: Float64Array, close: Float64Array, ...}`) |
| `self.history[TradeBar](symbol, 10)` | `this.history(TradeBar, symbol, 10)` |
| `self.get_parameter("period")` | `this.getParameter('period')` (из `config.json` / `--parameter`) |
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
| `qb = QuantBook()` в research.ipynb | `const qb = new QuantBook()` в REPL / `research.ts` |
| `pandas`/`numpy` в стратегии | не поддерживается; typed arrays / любая npm-библиотека |
| `lean live deploy --brokerage Binance --binance-api-key ...` | `quantlean live deploy --brokerage MyExchange --my-exchange-api-key ...` с брокером из `modules/` |

---

## 9. Порядок работ

### Фаза 0 — фиксация и каркас
- Форк `QuantConnect/Lean`, тег `node-base` на коммите `b07eecfc0dfcb1cf375acface16fa080288327cb`. Все изменения — в ветке `node`, upstream не подтягивается. lean-cli — только спецификация аргументов (коммит `fe67a7b`), код не форкается.
- `dotnet workload install wasm-tools` (.NET 10 SDK), Node ≥ 20.
- Пустой проект `Lean.Node` (`browser-wasm`, `[JSExport] string Ping()`), `dotnet publish -c Release`, запуск `node boot.mjs` → `pong`. Проверка `dotnet.js` под Node в текущем SDK, `setModuleImports`, `byte[]` и `Date` в обе стороны, исключения, запуск того же бандла в `worker_threads`.
- Критерий: интероп в обе стороны работает под Node на Linux, macOS, Windows из одного `runtime/`, в главном потоке и в воркере.

### Фаза 1 — ядро LEAN компилируется и линкуется в wasm
- `Lean.Node` ссылается на Common, Algorithm, Algorithm.Framework, Indicators, Engine (+ Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues, `RandomDataGenerator`.
- Python убирается полностью: удаляются `Common/Python/`, `AlgorithmFactory/Python/`, `Algorithm.Python/`, `Research/`, `Common/Data/UniverseSelection/UniversePythonWrapper.cs`, Python-часть `Engine/Results/Analysis`, `LiveCustomDataSubscriptionEnumeratorFactory.cs`; из ~110 файлов удаляются перегрузки с `PyObject`, `Py.GIL()`, `PythonUtil`, `PythonActivator`; из 969 generated-файлов снимается пустой `using` (sed); `PackageReference QuantConnect.pythonnet` удаляется из Common и Engine.
- `PublishTrimmed=false`.
- Критерий: `dotnet publish -r browser-wasm` без ошибок; рантайм в Node стартует; `typeof(QCAlgorithm)`, `typeof(Engine)`, `typeof(Brokerage)` резолвятся.

### Фаза 2 — бэктест C#-алгоритма под Node без потоков
- Правки LEAN: `Engine.cs`, `AlgorithmManager.cs` (`Begin / ProcessTimeSlice / End`), `BaseResultsHandler.cs`, `Composer.cs`, `DataMonitor.cs`, `OS.cs`, `WeightedWorkScheduler.cs`.
- `NodeDataProvider`, `NodeObjectStore`, `NodeLogHandler`, `NodeResultHandler`, `NodeSetupHandler`, `[JSExport] init/runBacktest`; `lean.json` передаётся в `Config` как есть.
- Метаданные `Data/` — в бандл через `WasmFilesToIncludeInFileSystem`; рыночные данные — с хоста (`data-folder`).
- Тест: `BasicTemplateAlgorithm` (C#) на `Data/` из репозитория; результат в формате LEAN; статистика = `ExpectedStatistics`.
- Первый замер скорости и памяти: интерпретатор vs AOT, `EmccMaximumHeapSize=4GB`, `WasmEnableSIMD`.
- Критерий: 10 регрессионных C#-алгоритмов дают ожидаемые `ExpectedStatistics`.

### Фаза 3 — мост JS ↔ C#
- `ObjectRegistry`, `Marshal`, `MemberResolver`, `[JSExport] call/get/set/construct/release`, `[JSImport] invokeCallback`.
- `AlgorithmJsWrapper`, `NodeSetupHandler.CreateAlgorithmInstance` → обёртка.
- Минимальный ручной набор прокси (QCAlgorithm, Slice, TradeBar, Symbol, Resolution, Portfolio, Securities) — до генератора.
- Тест: `BasicTemplate` на TS → та же статистика, что у C#/Python-оригинала.
- Критерий: хуки вызываются, колбэки (`schedule.on`, `consolidate`) работают, исключение в `onData` завершает бэктест с runtime error.

### Фаза 4 — генератор API, глобалы, camelCase
- `tools/ApiGen` → `api-manifest.json` + `types/globals.d.ts` (JSDoc из XML-доков).
- Прокси-классы из манифеста; установка в `globalThis` + `Lean`; ручной набор удаляется.
- Обёртки duck-typing: `BaseJsWrapper<T>`, модели фреймворка, `JsIndicator`, `JsData`, `JsConsolidator`.
- Критерий: любой публичный член `QCAlgorithm` доступен из TS с типами; `tsc --noEmit` ловит опечатки; 20 портированных стратегий компилируются и дают ожидаемую статистику.

### Фаза 5 — CLI и загрузчик
- `ClientLoader` (Babel, `require`-прокси, алиасы папок, `.env`, `config/*.config`, `overrideModule`), определение класса стратегии, воркер бэктеста с прогрессом.
- Команды: `init`, `create-project`/`project-create`, `delete-project`, `backtest` (с `--output`, `--detach`, `--debug inspector`, `--parameter`, `--backtest-name`, `--lean-config`, `--verbose`), `logs`, `config get/set/list/unset`, `object-store *`, `library add/remove`, `report`, `research` (REPL + `--script`).
- Разбор аргументов: таблица команд/опций генерируется из одного описания, `--help` совпадает по форме с click-выводом lean-cli.
- Критерий: `quantlean init && quantlean create-project T && quantlean backtest T` на чистой машине даёт результаты в `T/backtests/<ts>/` в формате LEAN; `quantlean report` строит HTML; стратегия без импортов LEAN компилируется `tsc` и отлаживается в inspector.

### Фаза 6 — корпус паритета Python → TS (бэктест)
- Порты из `Algorithm.Python/` (приоритет — с C#-двойником и `ExpectedStatistics`): 30 базовых, затем по надобности. Каждый — проект в `tests/parity/<name>/` (структура lean-cli-проекта) + ожидаемая статистика; раннер гоняет `quantlean backtest` в воркерах.
- Критерий: статистика совпадает с оригиналом; расхождения документированы.

### Фаза 7 — шаговый live-контур на C# (без внешнего брокера)
- Правки LEAN: `LiveSynchronizer.cs`, `LiveTradingRealTimeHandler.cs`, `BaseDataExchange.cs`, `DefaultBrokerageMessageHandler.cs`.
- `NodeLiveDataFeed`, `NodeLiveSynchronizer`, `NodeLiveRealTimeHandler`, `NodeLiveResultHandler`, `NodeLiveSetupHandler`, `NodeApi`, `NodeBrokerageMessageHandler`, `[JSExport] liveStart/liveStep/liveStop/liveSetTime/emitCommand`, JS-фабрика кастомных live-данных.
- `BrokerageJsWrapper` в части данных (`AggregationManager` + `pushTicks`), `PaperBrokerage` как исполнение, `quantlean live deploy --brokerage "Paper Trading" --data-provider-live <module>`.
- Тест replay: `modules/replay.data.ts` читает минутные данные из `data/` и пушит их с `ManualTimeProvider`; `BasicTemplate` в live-контуре с `PaperBrokerage`.
- Критерий: сделки и статистика replay совпадают с бэктестом того же периода; scheduled events срабатывают по времени `ManualTimeProvider`; `quantlean live stop` завершает алгоритм с `onEndOfAlgorithm`.

### Фаза 8 — брокер на JS и live-команды
- База `LeanBrokerage`/`LeanDataProvider`: `MessagePort`, батчинг тиков, `SyncBridge`, DTO, `static options` → динамические флаги CLI (флаг → env → `lean.json` → интерактивный запрос), `--environment` из `lean.json`.
- `BrokerAdapter` в воркере; `BrokerageJsWrapper` в части ордеров и аккаунта; `NodeLiveSetupHandler` через `SyncBridge`; сверка ордеров после `emitReconnected`; `--live-cash-balance`/`--live-holdings`.
- Команды `live stop/liquidate/submit-order/cancel-order/update-order/add-security/command` через `command-<id>.json`/`result-<id>.json`; `--detach` с pid-файлом; kill-switch на transport.
- Эталонный брокер для тестов: paper-брокер на JS поверх реального публичного websocket-стрима котировок (любая биржа с открытым стримом) с имитацией REST-задержек, отказов и обрыва.
- Критерий: тики доходят до `onData` с задержкой ≤ `live-step-interval`; `marketOrder` → `Submitted` → `Filled` через `emitOrderEvent`; обрыв → `onBrokerageDisconnect`, восстановление → `onBrokerageReconnect` и сверка; таймаут переподключения останавливает алгоритм с runtime error; `quantlean live submit-order` исполняется и возвращает `result-*.json`; падение воркера → kill-switch.

### Фаза 9 — optimize, data generate, data download, build
- `optimize`: порт Grid/Euler из `QuantConnect.Optimizer` на TS, пул воркеров, `--optimizer-config`, `--constraint`, `--estimate`, результаты в `optimizations/<ts>/` в формате LEAN.
- `data generate`: `RandomDataGenerator` в wasm через `[JSExport] generateData`.
- `data download`: `modules/<name>.data.ts` с `getHistory` → `LeanDataWriter` в wasm → zip в `data/`.
- `build`: `dotnet publish` форка + `ApiGen` → `runtime/`, `config set engine-runtime`.
- Критерий: `quantlean optimize` на `BasicTemplate` с одним параметром даёт таблицу результатов; сгенерированные данные читаются бэктестом; `data download` с replay-провайдером воспроизводит `data/`.

### Фаза 10 — дистрибутив
- `npm pack` → тарбол; `npm install -g` даёт `quantlean`. `runtime/` собирается `quantlean build` на машине разработчика пакета; бандл платформонезависим — собранный на Linux работает на macOS/Windows.
- AOT-сборка как default, интерпретатор — `--debug local-platform`.
- Критерий: `npm install -g` + `quantlean init/create-project/backtest/live deploy` работают на чистых Linux/macOS/Windows без .NET SDK.

---

## 10. Риски и ограничения

- **Скорость.** Интерпретатор Mono на порядок медленнее JIT; AOT сокращает разрыв до кратного. Каждый `this.xxx(...)` из TS — маршалинг на границе; горячие пути держать в C#-индикаторах/консолидаторах. Замер — в фазе 2.
- **Память.** 4 ГБ на wasm-экземпляр. Большие universe на минутках — несколько воркеров.
- **Однопоточность wasm.** Бэктест — один синхронный вызов в воркере. В live шаг и `onData` исполняются целиком; входящие события копятся в `MessagePort` — не теряются, но задерживаются; `this.history()` через `SyncBridge` блокирует воркер. Паузы GC Mono — stop-the-world, миллисекунды. HFT — нет; секундные/минутные стратегии — да.
- **Экспериментальные потоки .NET 10** не используются как основа.
- **Синхронные запросы к брокеру** (`getCashBalance`/`getAccountHoldings`/`getOpenOrders`/`getHistory`/`lookupSymbols`) блокируют engine-воркер; transport обязан отвечать из зеркала, где возможно.
- **Переподключения и состояние.** Зеркало состояния — ответственность брокера; движок сверяет открытые ордера после `emitReconnected`; fill, пришедший во время обрыва, должен прийти событием после восстановления.
- **Точность.** `decimal` → `double`. При необходимости — строковый канал.
- **DataFrame.** `History` в TS — массив баров/колонки; pandas-код переписывается вручную.
- **Загрузчик через Babel+eval.** Как и в `@backtest-kit/cli`: стеки ошибок требуют source map (включается в транспиляции); ESM-only зависимости из `node_modules` грузятся через `config/alias.config` с async-фабрикой; top-level `await` в точке входа не поддерживается (точка входа — класс, не скрипт).
- **Совместимость с lean-cli — по грамматике, не по исполнению.** Нет Docker-образов и Jupyter; `research` — REPL; `report` — своя HTML-реализация; брокеры QC не переносятся — каждый пишется на JS по контракту `LeanBrokerage`.
- **Reflection.Emit** (fasterflect, CloneExtensions, protobuf-net) — работает в интерпретаторе; под AOT интерпретируется. Trimming откладывается; бандл — десятки МБ.
- **Globalization/таймзоны.** ICU и TZDB увеличивают бандл; `InvariantGlobalization=true` требует проверки парсинга в LEAN. `DateTime.UtcNow` — часы хоста.
- **Утечки handle'ов.** `FinalizationRegistry` недетерминирован; для долгих live-сессий — явный `dispose()` на тяжёлых объектах и счётчик живых handle'ов.
- **Версии инструментов.** `dotnet.js` и формат ассетов меняются между мажорными версиями .NET; `global.json` фиксирует patch-версию .NET 10 SDK.

---

## 11. Структура репозитория (ветка `node` форка)

```
Lean/                       # форк, тег node-base = b07eecfc
  Common/ Algorithm/ Engine/ Brokerages/ ...   # ядро с точечными правками под wasm, без Python
  Lean.Node/                # C#-проект browser-wasm
    Bridge/ObjectRegistry.cs Marshal.cs MemberResolver.cs Exports.cs Imports.cs
    Wrappers/AlgorithmJsWrapper.cs BaseJsWrapper.cs <Model>JsWrapper.cs JsIndicator.cs JsData.cs JsConsolidator.cs
    Providers/NodeDataProvider.cs NodeObjectStore.cs NodeLogHandler.cs NodeResultHandler.cs NodeSetupHandler.cs NodeApi.cs
    Live/BrokerageJsWrapper.cs DataProviderJsWrapper.cs NodeLiveDataFeed.cs NodeLiveSynchronizer.cs NodeLiveRealTimeHandler.cs
         NodeLiveResultHandler.cs NodeLiveSetupHandler.cs NodeBrokerageMessageHandler.cs StepDataExchange.cs LiveExports.cs CommandExports.cs
    Tools/DataGeneratorExports.cs
    Lean.Node.csproj        # browser-wasm, WasmFilesToIncludeInFileSystem=Data/**
  tools/ApiGen/             # генератор types/globals.d.ts + api-manifest.json
  quantlean/                  # npm-пакет quantlean
    package.json
    bin/quantlean.mjs
    lib/cli/<command>.mjs   # init create-project delete-project backtest live/* research optimize report logs config object-store library data/* build
    lib/loader/client-loader.mjs resolve.mjs alias.mjs babel.mjs globals.mjs
    lib/engine/boot.mjs proxies.mjs marshal.mjs worker.mjs step.mjs
    lib/live/brokerage.mjs data-provider.mjs adapter.mjs sync-bridge.mjs commands.mjs
    types/globals.d.ts live.d.ts
    api-manifest.json
    sample-data/
    runtime/                # артефакт dotnet publish (в git не хранится)
    tests/parity/<name>/    # порты Algorithm.Python как lean-cli-проекты с ожидаемой статистикой
    tests/live/replay.test.mjs mock-exchange.test.mjs commands.test.mjs
```