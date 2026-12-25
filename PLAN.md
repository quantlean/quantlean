# LEAN → Node.js: plan for porting the QuantConnect engine to wasm + Mono, TypeScript strategies, brokerages in JS, CLI following the lean-cli grammar

Date: 2026-12-23. Basis: LEAN master, commit `b07eecfc0dfcb1cf375acface16fa080288327cb` (2026-12-22), `net10.0`, `QuantConnect.pythonnet 2.0.72`; lean-cli master, commit `fe67a7b` (2026-12-22) — only as the argument specification; `@backtest-kit/cli` 24.2.0 — the model for the loader.

Everything described below — backtest, research, optimize, live — runs on the machine where the command is launched, as ordinary Node processes. The distribution has no external services; the only network contact is the exchange that the user's JS brokerage connects to with the user's keys.

---

## 1. Goal and end result

Goal: QuantConnect application Python code (strategies, framework models, custom indicators, custom data) is ported to Node.js + TypeScript almost mechanically: `self` → `this`, `snake_case` → `camelCase`, everything else is the same LEAN API. Both modes work: backtest and live; in live, brokerages and feeds are written in ordinary JS (websocket, REST, any npm packages) and themselves call the C# engine when data and order events arrive. The workflow and command-line arguments mirror `lean-cli` (`lean backtest "My Project"`, `lean live deploy ...`, `lean create-project`, `lean init`, `lean config set`).

The end result is an npm package `quantlean` (binary `quantlean`) that is installed with `npm install -g` (from the registry or from a tarball) and works on Linux/macOS/Windows without the .NET SDK and without Docker. Package contents:

```
quantlean/
  runtime/                 # result of dotnet publish -r browser-wasm
    dotnet.js              # runtime loader (works in Node ≥ 20)
    dotnet.native.wasm     # Mono runtime built with Emscripten
    dotnet.native.js
    dotnet.runtime.js
    *.wasm                 # managed QuantConnect.* assemblies in webcil format
    data/                  # market-hours, symbol-properties and other LEAN metadata (virtual FS)
  lib/
    cli/                   # commands: backtest, live, research, optimize, report, create-project, init, config, data, logs, object-store, library, build
    loader/                # ClientLoader: Babel transpilation, eval with a custom require, folder aliases, .env, globals
    engine/                # wasm boot, proxy classes, marshaling, step loop, engine worker
    live/                  # LeanBrokerage (base for brokerages in JS), adapter, SyncBridge, file commands
    api-manifest.json      # description of types/members/overloads, generated from the assemblies
  types/
    globals.d.ts           # declare global { class QCAlgorithm ... } — camelCase, with JSDoc
    live.d.ts              # LeanBrokerage, DTOs (OrderSnapshot, TickSnapshot, ...)
  sample-data/             # minimal data set for quantlean init (SPY minute for a few days, etc.)
  bin/quantlean.mjs
```

The user's project (same structure as `lean create-project` creates in lean-cli, only the language is TypeScript):

```
My Project/
  main.ts                  # strategy class; no LEAN imports — everything is in globalThis
  config.json              # {"algorithm-language": "TypeScript", "parameters": {...}, "description": "", "local-id": 1}
  research.ts              # analog of research.ipynb: a script with QuantBook
  tsconfig.json            # "types": ["quantlean/types/globals"]
  modules/                 # (optional) my-exchange.brokerage.ts, my-feed.data.ts
  backtests/2026-12-23_14-55-00/   # results: <name>.json, <name>-order-events.json, log.txt, config
  live/2026-12-23_15-10-00/        # live results, command-*.json / result-*.json, pid
  optimizations/2026-12-23_16-00-00/
```

The strategy has no imports at all, as in Python QC after `from AlgorithmImports import *`; only the CLI installs the globals:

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

The user's brokerage is an ordinary JS class in `modules/my-exchange.brokerage.ts` (or an npm package); it lives on the Node main thread, and the engine does not block it:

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
    // private channel → this.emitOrderEvent({...}), this.emitAccountChanged({...})
  }
  subscribe(symbols, tickTypes) { /* subscribe to the stream */ }
  async placeOrder(o: OrderSnapshot) { /* REST */ return true; }
  async cancelOrder(o: OrderSnapshot) { return true; }
  async getCashBalance() { return [{ currency: 'USDT', amount: 1234.5 }]; }
  async getAccountHoldings() { return []; }
  async getOpenOrders() { return []; }
  async getHistory(req: HistoryRequest) { /* REST klines → bars */ return []; }
}
```

Running:

```bash
quantlean init                                   # lean.json + data/ in the current folder
quantlean create-project "My Project"            # main.ts, config.json, research.ts, tsconfig.json
quantlean backtest "My Project"                  # results in "My Project/backtests/<timestamp>/"
quantlean live deploy "My Project" --brokerage MyExchange --my-exchange-api-key ... --data-provider-live MyExchange
quantlean live stop "My Project"
quantlean research "My Project"                  # REPL with QuantBook and globals
quantlean optimize "My Project" --strategy "Grid Search" --target "Sharpe Ratio" --target-direction max --parameter period 10 50 5
quantlean report --backtest-results "My Project/backtests/2026-12-23_14-55-00/BasicTemplate.json"
```

The live process lives on this same machine: `--detach` leaves a background process with a pid file in `live/<ts>/`, `live stop` shuts it down; systemd/pm2/Docker on top is up to the user, the CLI does not require them.

---

## 2. Technical base: what is available in .NET 10 and what is not

- The only supported wasm target in .NET 10 is `browser-wasm` (Mono runtime compiled with Emscripten, workload `wasm-tools`). Despite the name, `dotnet.js` detects Node as the host and loads assets via `fs`; this is a supported scenario (the runtime's own tests run on it).
- There is no WASI in .NET 10: the `wasi-experimental` workload was removed as early as .NET 9 and did not return in .NET 10. `node:wasi` is not considered as a path.
- JS interop: `System.Runtime.InteropServices.JavaScript` — the attributes `[JSExport]` (JS calls C#) and `[JSImport]` (C# calls JS), static methods only. Supported types: primitives, `string`, `DateTime`, `byte[]`/`int[]`/`double[]`/`string[]`, `JSObject`, `Task`/`Task<T>`, `Action`/`Func` delegates, `object` via `JSType.Any`, exceptions in both directions. Calls are synchronous in both directions; a `Task<T>` from JS can only be `await`-ed in asynchronous C#; a blocking `.Result` on the single thread is a deadlock.
- Multithreading: remains experimental in .NET 10 (packages `Microsoft.NET.WebAssembly.Threading` 10.0.x and `Microsoft.NETCore.App.Runtime.Mono.multithread.browser-wasm`) with open bugs (for example, `SynchronizationLockException` in `System.Threading.Timer` with `WasmEnableThreads=true`). The project is designed to be strictly single-threaded inside wasm; `new Thread(...).Start()` in single-threaded wasm throws `PlatformNotSupportedException`. Parallelism comes from Node (`worker_threads`): one wasm instance per worker.
- Networking inside wasm: `System.Net.Sockets` is absent, `HttpClient` works on top of fetch, `ClientWebSocket` on top of the JS WebSocket. All of the project's network code is on the JS side.
- Memory: wasm32, a 4 GB ceiling per instance (`EmccMaximumHeapSize`); memory64 does not ship in .NET 10.
- Execution modes: the Mono interpreter (default) or AOT (`RunAOTCompilation=true`; in .NET 10 `WasmStripILAfterAOT` is enabled by default). Reflection.Emit and `Expression.Compile()` work in the interpreter; under AOT, dynamically generated code is executed by the interpreter (mixed mode).
- There is no native code in the LEAN core: not a single `DllImport`/`NativeLibrary` in Common, Algorithm, Algorithm.Framework, Indicators, Engine, AlgorithmFactory, Configuration, Logging, Compression, Queues, Messaging, Brokerages, Api. All NuGet dependencies are managed: Accord 3.6, MathNet.Numerics 5, NodaTime 3, Newtonsoft.Json 13, QLNet, protobuf-net 3, fasterflect 3, CloneExtensions, DotNetZip, SharpZipLib, System.ComponentModel.Composition, Microsoft.IO.RecyclableMemoryStream, RestSharp, CsvHelper.

Conclusion: building the LEAN core into a single cross-platform wasm bundle is technically feasible; the scope of work is removing threads and blocking waits, replacing disk IO with Node host functions, brokerage transport in JS, the JS binding itself, and the CLI.

---

## 3. LEAN inventory: what exactly prevents running in single-threaded wasm

Figures are for commit `b07eecfc` (excluding Tests, ToolBox). `Engine` references Brokerages, Api, Algorithm.CSharp, AlgorithmFactory, Algorithm, Compression, Configuration, Indicators, Common, Logging — all of them end up in the bundle.

**Backtest path — threads and blocking:**
- `Engine/Engine.cs:77` — `Task.Run(StaticInitializations)` + `.Result` on line 121 (MarketHoursDatabase); a deadlock in a single-threaded runtime. Made synchronous.
- `Engine/Engine.cs:352-384` — `Isolator.ExecuteWithTimeLimit(...)`: `Task.Factory.StartNew(codeBlock)` + `MonitorTask` with `Thread.Sleep` in a loop (`Common/Isolator.cs:70`). Deadlock. Bypassed with a flag: `codeBlock()` inline.
- `Engine/Engine.cs:444` — `Thread.Sleep` in the loop waiting for the result handler. Removed together with its thread.
- `Engine/Results/BaseResultsHandler.cs:519` — `_updateRunner = new Thread(Run)`; `BacktestingResultHandler.Run` spins on `ExitEvent.WaitOne(50)`. Replaced with `PumpOnce()` from the main loop.
- `Common/Util/WorkerThread.cs` — the thread for `Isolator`; not created.
- `Engine/DataFeeds/WorkScheduling/WeightedWorkScheduler.cs` — subscription prefetch scheduler in `FileSystemDataFeed`; needs a single-threaded mode.
- `Common/Data/DataMonitor.cs`, `Common/OS.cs` — background monitors; disabled.
- `Thread.Sleep` — 11 occurrences in the core in total.

**Live path — threads and blocking (replaced with a push model):**
- `Engine/DataFeeds/LiveSynchronizer.cs:112` — `_newLiveDataEmitted.Wait()` without a timeout inside `StreamData()`: the main loop sleeps until the producer thread puts data in. In wasm this blocks the Node event loop, and the producer (the websocket callback) will never come.
- `Engine/AlgorithmManager.cs:191` — `foreach (var timeSlice in Stream(...))`: the loop body (lines 191–660) is not extracted into a method; inside, per slice, `realtime.ScanPastEvents(time)`, `transactions.ProcessSynchronousEvents()`, `results.ProcessSynchronousEvents()`, `realtime.SetTime(...)`. Refactored into `Begin / ProcessTimeSlice / End`.
- `Engine/RealTime/LiveTradingRealTimeHandler.cs:140` — `_realTimeThread = new Thread(Run)`, loop `while (!cancelled) { ScanPastEvents; Thread.Sleep }` (line 177). Replaced with `Tick(utcNow)` from the step.
- `Engine/DataFeeds/BaseDataExchange.cs:147` — the `ConsumeEnumerators()` thread for custom data and universe in live; `LiveTradingDataFeed.GetBaseDataExchange()` is virtual (line 192). Replaced with a step-based `PumpOnce()` version.
- `Engine/DataFeeds/RealTimeScheduleEventService.cs`, `Common/RealTimeSynchronizedTimer.cs` — thread-based timers; replaced with JS timers.
- `Engine/TransactionHandlers/BrokerageTransactionHandler.cs:299` — `OrderRequestProcessingPool.Synchronous` already exists when `ConcurrencyEnabled=false`; `ticket.OrderSet.WaitOne(timeout)` (line 421) returns immediately in this mode. Used as is.
- `Engine/Results/LiveTradingResultHandler.cs` — the update thread; replaced with `PumpOnce()`.
- `Common/Brokerages/DefaultBrokerageMessageHandler.cs:195` — `Task.Run` with a delay to check reconnection; in single-threaded wasm the task never starts. Replaced with a deadline checked on every step.
- `Engine/Setup/BrokerageSetupHandler.cs` — on startup synchronously calls `brokerage.Connect()` (195), `GetCashBalance()` (379), `GetAccountHoldings()` (424), `GetOpenOrders()` (492) and history for warm-up. The only places where C# waits for the brokerage's response synchronously.
- `Brokerages/Brokerage.cs` — abstract base with the event implementation (`OnOrderEvents`, `OnAccountChanged`, `OnMessage`, `OnOrderIdChanged`, `OnOptionPositionAssigned`, ...) — the base for the JS wrapper. `IBrokerage` — 23 members.
- `Engine/DataFeeds/AggregationManager.cs` — aggregator of ticks into bars per subscription, pure C#, used by all LEAN brokerages; reused.
- `Brokerages/Paper/PaperBrokerage.cs`, `Brokerages/Backtesting/BacktestingBrokerage.cs` — paper execution in C#; compiled into the bundle and used as `--brokerage "Paper Trading"`.
- Commands in live: LEAN can accept commands as `command*.json` files from the working folder (`FileCommandHandler`); lean-cli writes `command-<id>.json` to the run folder and waits for `result-<id>.json` for up to 30 s. The protocol is reused.

**Plugin loading via MEF** — `Common/Util/Composer.cs`: scans a directory (`Directory.EnumerateFiles(..., "*.dll")`, `Assembly.LoadFrom`). In wasm there are no assemblies on disk. Replaced with an explicit `AssemblyCatalog` list.

**Algorithm loading** — `AlgorithmFactory/Loader.cs`: the `Language.Python` and `Language.CSharp` branches (`Assembly.LoadFrom`). Both are unusable; `BacktestingSetupHandler.CreateAlgorithmInstance` is `virtual`, `BrokerageSetupHandler` inherits it; it is overridden and returns the JS wrapper.

**Disk IO** — 32 places with `File.*`/`FileStream`/`StreamReader` in Common+Engine (`MarketHoursDatabase`, `SymbolPropertiesDatabase`, `Config`, `LocalObjectStore`, `LeanDataWriter`). Market data is read through `IDataProvider.Fetch(string key) → Stream` (`DefaultDataProvider`, with `ZipDataCacheProvider`, `LocalDiskMapFileProvider`, `LocalDiskFactorFileProvider` on top of it) — swapped out without changes to the consumers.

**pythonnet** — `using Python.Runtime;` in 1077 files of Common, of which 969 are generated `Common/Data/Fundamental/Generated/*.cs` with an unused `using`. Actually using `PyObject`/`Py.GIL`: ~110 files (Common/Python — 29, Common/Securities — 14, Common/Exceptions — 10, Algorithm — 17, Algorithm.Framework — 19, Indicators — 13, Engine — 2, AlgorithmFactory — 3, Common/Data/UniverseSelection — 7). Python is not needed and is removed entirely.

**Corpus for parity verification**: 727 C# algorithms in `Algorithm.CSharp/` with `ExpectedStatistics` and 458 Python algorithms in `Algorithm.Python/`.

---

## 4. Architecture: the shared C# layer and the binding

### 4.1. The `Lean.Node` project (`RuntimeIdentifier=browser-wasm`, `OutputType=Exe`)

References: Common, Algorithm, Algorithm.Framework, Indicators, Engine (and transitively Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues, plus `RandomDataGenerator` from ToolBox (for `data generate`). Launcher, Research, the rest of ToolBox, Optimizer, Report are not included.

Components:

- **`ObjectRegistry`** — a table `int handle → object` with a free list and a reference counter. Any managed object that goes to JS gets a handle; JS stores only the number. Handles are valid only in the thread where the wasm instance lives.
- **`Marshal`** — value conversion at the boundary. Going to JS: `bool/int/long/double/decimal` → `number` (decimal via `double`), `string`, `DateTime` → `number` (Unix UTC ms, JS wraps it in a `Date`), `TimeSpan` → `number` (ms), enum → `number`, `null`, arrays of primitives → typed arrays, everything else → `{h: handle, t: typeId}`. Coming from JS: primitives, `Date`, `{h}` references, functions as `JSObject` (wrapped in `Action<T>`/`Func<T,R>` invoked via `[JSImport] invokeCallback`), type classes as `{t: typeId}` (generic calls like `history(TradeBar, ...)`).
- **`MemberResolver`** — selects an overload by `(typeId, camelCaseName, arity, runtime argument types)` (analog of `MethodBinder` in pythonnet). The name is converted `camelCase → PascalCase`; collisions are specified explicitly in the manifest. The result is cached.
- **`[JSExport]` entry points** (static): `init(configJson)`, `call(h, member, args)`, `get(h, member)`, `set(h, member, value)`, `construct(typeId, args)`, `release(h)`, `getStatic(typeId, member)`, `enumValues(typeId)`, `createAlgorithm(jsInstance)`, `runBacktest() → resultJson`, `createQuantBook()`; for live — `liveStart()`, `liveStep(utcNowMs)`, `liveStop()`, `liveSetTime(ms)`, `pushTicks(batch)`, `pushBar(...)`, `emitOrderEvent(...)`, `emitOrderIdChanged(...)`, `emitAccountChanged(...)`, `emitMessage(...)`, `emitDisconnected()`, `emitReconnected()`, `emitOptionAssignment(...)`, `emitDelisting(...)`, `emitNewBrokerageOrder(...)`, `emitCommand(json) → resultJson`; for the data generator — `generateData(configJson)`. Arguments and results are `object`/`object[]` with `JSType.Any`; JSON only as a fallback.
- **`[JSImport]` host functions** (module `lean-host`): `readFile(path) → byte[]`, `exists(path) → bool`, `writeFile(path, bytes)`, `listDir(path) → string[]`, `log(level, message)`, `invokeCallback(fn, args) → any`, `progress(pct, message)`; for the brokerage — `brokerPlaceOrder(orderJson) → bool`, `brokerUpdateOrder`, `brokerCancelOrder`, `brokerIsConnected`, `brokerSubscribe(symbolId, tickType)`, `brokerUnsubscribe`, `brokerGetCashBalance() → json`, `brokerGetAccountHoldings() → json`, `brokerGetOpenOrders() → json`, `brokerGetHistory(requestJson) → json`, `brokerLookupSymbols(requestJson) → json`, `brokerDisconnect()`.
- **`AlgorithmJsWrapper : IAlgorithm`** — a mirror of `AlgorithmPythonWrapper` (1343 lines). Inside: a managed `QCAlgorithm` instance and the `JSObject` of the user's instance. On creation it checks which hooks are defined in the JS class; the defined ones are called through JS, the remaining `IAlgorithm` members (80 members) are delegated to the managed base. Hooks: `initialize`, `onData`, `onOrderEvent`, `onEndOfDay`, `onEndOfAlgorithm`, `onSecuritiesChanged`, `onMarginCall`, `onMarginCallWarning`, `onWarmupFinished`, `onSplits`, `onDividends`, `onDelistings`, `onSymbolChangedEvents`, `onBrokerageMessage`, `onBrokerageDisconnect`, `onBrokerageReconnect`, `onFrameworkData`, `onFrameworkSecuritiesChanged`, `onAssignmentOrderEvent`, `onCommand`.
- **Duck-typing wrappers** — modeled on `BasePythonWrapper<T>`: `AlphaModelJsWrapper`, `PortfolioConstructionModelJsWrapper`, `RiskManagementModelJsWrapper`, `ExecutionModelJsWrapper`, `UniverseSelectionModelJsWrapper`, `FeeModelJsWrapper`, `SlippageModelJsWrapper`, `FillModelJsWrapper`, `BuyingPowerModelJsWrapper`, `SecurityInitializerJsWrapper`, `JsIndicator`, `JsData` (`getSource`/`reader` are called from C#), `JsConsolidator`. Base `BaseJsWrapper<TInterface>`: member validation, cache, exceptions.
- **`NodeDataProvider : IDataProvider`** — `Fetch(key)` → `readFile` → `MemoryStream`; `ZipDataCacheProvider` and the map/factor providers work on top of it without changes. **`NodeObjectStore : IObjectStore`** — via `readFile`/`writeFile`/`listDir` in the workspace's `storage/`.
- **`NodeResultHandler : BacktestingResultHandler`**, **`NodeLiveResultHandler : LiveTradingResultHandler`** — without a background thread: `PumpOnce()` from the main loop/step; the result is written to the output folder in LEAN format (`<name>.json`, `<name>-order-events.json`, `log.txt`); in live, statistics go to JS as a `status` event.
- **`NodeSetupHandler : BacktestingSetupHandler`**, **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `CreateAlgorithmInstance` → `AlgorithmJsWrapper`; the live variant creates `BrokerageJsWrapper` or `PaperBrokerage`; `IApi` → `NodeApi` (an interface stub, all methods are no-ops).
- **`NodeLogHandler : ILogHandler`** — to the host's `log`. **`Program.Main`** — empty; initialization through `init(configJson)`: `Config.Reset()` + `MergeCommandLineArgumentsWithConfiguration` (LEAN `lean.json` keys as is), `Composer`, `Globals`, `Log.LogHandler`, `BacktestNodePacket`/`LiveNodePacket` without `JobQueue`.

Changes to LEAN itself (minimal, in the fork, under `#if BROWSER` or `OperatingSystem.IsBrowser()`):
1. `Engine.cs`: synchronous MHDB loading; bypass `Isolator`; wait for results without `Thread.Sleep`.
2. `AlgorithmManager.cs`: `Run` → `Begin(...)`, `ProcessTimeSlice(TimeSlice)`, `End()`; `Run` = `Begin; foreach Process; End`.
3. `BaseResultsHandler.cs`: do not start `_updateRunner`, public `PumpOnce()`.
4. `LiveSynchronizer.cs`: `TryGetTimeSlice(utcNow, out TimeSlice)` without `Wait()`.
5. `LiveTradingRealTimeHandler.cs`: without `_realTimeThread`; public `Tick(utcNow)`.
6. `BaseDataExchange.cs`: `ConsumeEnumerators()` → `protected`; a `StepDataExchange` descendant with `PumpOnce()`.
7. `DefaultBrokerageMessageHandler.cs`: a deadline instead of `Task.Run`, `CheckDeadlines(utcNow)`.
8. `Composer.cs`: a constructor with an explicit list of assemblies.
9. `DataMonitor.cs`, `OS.cs`: do not start threads.
10. `WeightedWorkScheduler.cs`: single-threaded mode.
11. `File.*` in MHDB/SPDB etc.: metadata is placed into the virtual FS via `WasmFilesToIncludeInFileSystem`, `Globals.DataFolder` points into the VFS; market data goes through `NodeDataProvider` with host paths from `lean.json` (`data-folder`).

### 4.2. Generator of `types/globals.d.ts` and the manifest (`tools/ApiGen`, a .NET console application at build time)

An analog of `quantconnect-stubs-generator`. Reflection over `QuantConnect.*.dll` + XML documentation:
- Types: public classes, interfaces, enums, structs from `QuantConnect.*`, plus BCL types in signatures (`DateTime` → `Date`, `TimeSpan` → wrapper, `IEnumerable<T>` → `Iterable<T>`, `Dictionary<K,V>` → wrapper with `get/has/keys`, numeric → `number`, `Func/Action` → function types).
- Members → `camelCase` (methods, properties, fields, events). Type names and enum members are `PascalCase` (`Resolution.Minute`, `OrderType.MarketOnOpen`); switchable by a generator option.
- Overloads → TS overload signatures; generic methods (`History<T>`) → first parameter `type: Constructor<T>`.
- `[Obsolete]` (optionally with `@deprecated`) and `[JsHidden]` are excluded.
- XML `<summary>`/`<param>` → JSDoc.
- Output: `types/globals.d.ts` (everything inside `declare global { ... }`, plus a `Lean` namespace object with the same names) and `api-manifest.json` (typeId, name, members, overloads with parameter types, static/property/enum flags, the list of names for `globalThis`). The brokerage contract (`LeanBrokerage`, DTOs) is described by hand in `types/live.d.ts`.

---

## 5. Entry-point loader and globals (modeled on `@backtest-kit/cli`)

The principle is the same as in `@backtest-kit/cli` 24.2.0: the CLI is the sole owner of the runtime; application code imports nothing from the library and receives it through `globalThis`, which the CLI fills before the entry point executes. In `@backtest-kit/cli` this is implemented as: `globalThis.BacktestKit = ...` + `overrideModule('backtest-kit', BacktestKit)` (substitution in `Module._cache` and a `Module._resolveFilename` hook), and the entry point is read from disk, transpiled with Babel (`preset-env` + `preset-typescript`, the `transform-modules-umd` plugin with a `globals` map) and executed via `eval` inside a function with its own `require` proxy (`CREATE_BASE_REQUIRE_FN`): known packages → globals, `./`/`../` → recursive loading by a child `ClientLoader`, a bare name matching a top-level project folder → folder alias, everything else → `createRequire` from `node_modules`. Before loading, `ResolveService` does `process.chdir` into the entry point's folder and loads `.env` (root, then the strategy folder, with override). This is carried over one to one, with the domain replaced.

### 5.1. What is installed into `globalThis` before the user's code executes

- All classes, marker interfaces and enums from `api-manifest.json`: `QCAlgorithm`, `QuantBook`, `Slice`, `TradeBar`, `QuoteBar`, `Tick`, `Symbol`, `Resolution`, `Market`, `SecurityType`, `OrderType`, `OrderStatus`, `TickType`, `Field`, `TimeSpan`, indicators (`SimpleMovingAverage`, ...), the framework (`AlphaModel`, `PortfolioConstructionModel`, ...), `JsIndicator`, `JsData`, `LeanBrokerage`, etc. — exactly what `from AlgorithmImports import *` gives in Python.
- A `globalThis.Lean` namespace object with the same names — for code that does not want to rely on bare globals.
- `overrideModule('quantlean', Lean)` — if application code or one of its dependencies from `node_modules` nevertheless does `require('quantlean')`, it gets the same single instance, not a second runtime.
- A check in the `QCAlgorithm` constructor: if the globals are not initialized (the code was not launched through the CLI) — a clear error "run it with quantlean".

### 5.2. ClientLoader

- Input: the absolute path of the entry point and the base folder. Reads the file, transpiles with Babel (`preset-env` + `preset-typescript`, `tsx` → `+ react`), modules → CommonJS, executes `eval` inside a function with `require`, `module`, `exports`, `__filename`, `__dirname`.
- The `require` proxy, in order: the alias table from `config/alias.config` → `'quantlean'`/`'lean'`/`'AlgorithmImports'` → globals → `./`/`../` → child loader (cache by absolute path, cycle detection) → the name of a top-level folder of the project or workspace (except `backtests`, `live`, `optimizations`, `modules`, `config`, `node_modules`, `data`, `storage`) → folder alias, `index.ts|tsx|mjs|cjs|js|json` → everything else → `createRequire(<project folder>)`.
- Entry-point formats: `.ts`, `.tsx`, `.mjs`, `.cjs`, `.js`, `.json`. The Babel path is the main one, shared by all formats, with source maps for error stacks.
- Strategy class detection (analog of `algorithm-type-name` in lean-cli, where for Python the file name is taken and for C# the regex `class X : QCAlgorithm`): `default` is taken from `module.exports`, otherwise the single export that extends `globalThis.QCAlgorithm`; if there are several exports — the `algorithm-type-name` key in `lean.json` or the project's `config.json`; if there are no exports — the regex `class\s+(\w+)\s+extends\s+QCAlgorithm` over the source and an error with the hint "export the class".
- Project modules (analog of `modules/<mode>.module` in `@backtest-kit/cli`): `modules/<name>.brokerage.ts` — a brokerage, `modules/<name>.data.ts` — a data provider (live feed and/or historical download); loaded by the same `ClientLoader`, on the main thread, with "light" globals (enums and DTO helpers without wasm).
- Workspace configs (analog of `config/*.config` in `@backtest-kit/cli`, same order): `config/setup.config.ts` (side effect, one-time initialization), `config/loader.config.ts` (exports an async function that the CLI `await`s before the strategy — waiting for a DB, warming up), `config/alias.config.ts` (module substitution by name; `default` is an object or an async factory). All are optional; looked up in the project folder, then in the workspace (where `lean.json` is).
- `.env`: the workspace (next to `lean.json`), then the project folder with override — as in `ResolveService.attachJavascript`.
- `process.chdir(<project folder>)` before execution; relative paths in the strategy are resolved from the project.

### 5.3. Where the code executes

- **Backtest**: the CLI process spawns a `worker_threads` worker; the worker boots wasm, installs the globals, loads the entry point through `ClientLoader`, runs `runBacktest`, writes the results, and reports progress to the main thread. Several backtests (`optimize`) — a worker pool, one wasm instance per worker.
- **Live**: the engine worker (wasm + strategy + brokerage adapter); the main thread — the brokerage from `modules/<name>.brokerage.ts` (or `Paper Trading` in C# with a JS feed), file commands, kill-switch. All in a single `node` process on this machine; `--detach` is the same process, detached from the terminal.
- **Research**: the main thread, a Node REPL with the same globals and `QuantBook`; the project's `research.ts` is executed by the `ClientLoader` as a script (`quantlean research "My Project" --script`).
- `--debug inspector`: the worker starts with `--inspect-brk`; the strategy is debugged with the standard Node inspector (`create-project` creates the VS Code `launch.json`).

### 5.4. Types in the project

`tsconfig.json` from `create-project`: `"types": ["quantlean/types/globals", "quantlean/types/live"]`, `"moduleResolution": "bundler"`, `paths` for folder aliases (as in the `@backtest-kit/cli` README). Type checking is the project's ordinary `tsc --noEmit`.

---

## 6. The `quantlean` CLI: commands and arguments following lean-cli

The grammar, command names and option names mirror lean-cli (click): the positional `PROJECT` is a folder (`main.ts` is executed) or a file; every command has the common options `--lean-config FILE` (the nearest `lean.json` up the tree), `--verbose`, `--help`. Output folders: `PROJECT/backtests/<yyyy-MM-dd_HH-mm-ss>/`, `PROJECT/live/<...>/`, `PROJECT/optimizations/<...>/` (the name format is lean-cli's `OUTPUT_DIRECTORY_NAME_FORMAT`). Workspace: `lean.json` (the same format as LEAN's `Launcher/config.json`; read by the C# `Config` as is), `data/` (`data-folder`), `storage/` (object store). User CLI settings — `~/.quantlean/config` (analog of `~/.lean/config`). The Docker image options (`--image`, `--update`, `--no-update`, `--extra-docker-config`, `--python-venv`, `--release`) do not exist in quantlean — there is no image, the engine is inside the package.

| Command | Options |
|---|---|
| `quantlean init` | `-l/--language [typescript]`; creates `lean.json` and `data/` with samples from the package's `sample-data/` |
| `quantlean create-project NAME` (= `project-create`) | `-l/--language [typescript]`; creates `main.ts`, `config.json`, `research.ts`, `tsconfig.json`, `.vscode/launch.json` |
| `quantlean delete-project PROJECT` (= `project-delete`) | — |
| `quantlean backtest PROJECT` | `--output DIR`, `-d/--detach` (background process, pid in the output folder), `--debug [inspector\|local-platform]`, `--parameter K V` (repeatable), `--backtest-name TEXT`, `--data-provider-historical NAME` (`Local` by default = `data/`; otherwise the name of `modules/<name>.data.ts`) |
| `quantlean live deploy PROJECT` | `--environment TEXT` (from `environments` in `lean.json`), `--brokerage NAME` (`Paper Trading` or the `brokerageName` of a JS brokerage), `--data-provider-live NAME`, `--data-provider-historical NAME`, `--output DIR`, `-d/--detach`, `--live-cash-balance CUR:AMT,...`, `--live-holdings sym:id:qty:avg,...`, `--show-secrets`; the options of a specific brokerage (`--my-exchange-api-key` …) are declared by the brokerage module itself via `static options` — the CLI registers them dynamically with the same rules as lean-cli: flag → environment variable → `lean.json` → interactive prompt (an error in non-interactive mode) |
| `quantlean live stop PROJECT` | — ; `command-<id>.json` with `QuitCommand` into the latest `PROJECT/live/<ts>/`, waits for `result-<id>.json` for up to 30 s |
| `quantlean live liquidate PROJECT` | `--ticker`, `--market`, `--security-type` |
| `quantlean live submit-order PROJECT` | `--ticker`, `--market`, `--security-type`, `--order-type`, `--quantity`, `--limit-price`, `--stop-price`, `--tag` |
| `quantlean live cancel-order PROJECT` | `--order-id` |
| `quantlean live update-order PROJECT` | `--order-id`, `--quantity`, `--limit-price`, `--stop-price`, `--tag` |
| `quantlean live add-security PROJECT` | `--ticker`, `--market`, `--security-type`, `--resolution`, `--fill-data-forward`, `--leverage`, `--extended-market-hours` |
| `quantlean live command PROJECT` | `--data JSON` (`$type` + fields, as in lean-cli) |
| `quantlean research PROJECT` | Node REPL with the globals and `QuantBook`; `--script` executes `research.ts`; `--port`, `--no-open` are accepted and ignored with a warning (a Jupyter kernel on tslab is a possible extension, out of scope) |
| `quantlean optimize PROJECT` | `--optimizer-config FILE` (the `Optimizer.Launcher/config.json` format), `--strategy [Grid Search\|Euler Search]`, `--target TEXT`, `--target-direction [min\|max]`, `--parameter NAME MIN MAX STEP` (repeatable), `--constraint "stat op value"` (repeatable), `--estimate`, `--max-concurrent-backtests N`, `--output DIR`, `-d/--detach`; orchestration — a worker pool in JS, the search strategies — a port of `QuantConnect.Optimizer` (Grid/Euler) to TS |
| `quantlean report` | `--backtest-results FILE`, `--live-results FILE`, `--report-destination FILE`, `--strategy-name`, `--strategy-version`, `--strategy-description`, `--css FILE`, `--html FILE`, `--overwrite`, `--pdf`; the HTML is built in JS from the LEAN result (`QuantConnect.Report` is tied to Python charts and is not ported) |
| `quantlean logs` | `--backtest` / `--live` / `--optimization`, `--project DIR` → prints the `log.txt` of the latest run |
| `quantlean config get KEY` / `set KEY VALUE` / `unset KEY` / `list` | keys: `default-language` (`typescript`), `engine-runtime` (path to a custom `runtime/`), `file-permissions`, `default-output-folder` |
| `quantlean object-store get/set/list/ls/delete/properties` | works with the workspace's `storage/` (the `LocalObjectStore` format) |
| `quantlean library add PROJECT NAME` / `remove PROJECT NAME` | `--version`, `--no-local`; an npm package in the project's `package.json` + `npm install` |
| `quantlean data generate` | `--start yyyyMMdd`, `--end`, `--symbol-count`, `--tickers`, `--security-type`, `--resolution`, `--data-density`, `--include-coarse`, `--market`, `--quote-trade-ratio`, `--random-seed`, `--ipo-percentage`, `--rename-percentage`, `--splits-percentage`, `--dividends-percentage`, `--dividend-every-quarter-percentage`, `--option-price-engine`, `--volatility-model-resolution`, `--chain-symbol-count`; runs LEAN's `RandomDataGenerator` in wasm |
| `quantlean data download` | `--data-provider-historical NAME` (`modules/<name>.data.ts` with `getHistory`), `--dataset`, `--data-type`, `--ticker`, `--resolution`, `--security-type`, `--start`, `--end`, `--overwrite`, `-y/--yes`; writes zips in LEAN format into `data/` |
| `quantlean build` | builds `runtime/` from the fork with a local .NET SDK (`dotnet publish` + `ApiGen`); the result is plugged in via `config set engine-runtime` |

Behavior preserved for workflow compatibility: `--lean-config` and the search for the nearest `lean.json`; the project's `config.json` with `parameters` (they go into `Config["parameters"]`, available as `this.getParameter('period')`), `description`, `local-id`; `algorithm-type-name`/`algorithm-location`/`algorithm-language: "TypeScript"` are set by the CLI in the engine config before `init`; `environments` in `lean.json` with the keys `live-mode`, `brokerage`, `data-queue-handler`, `history-provider` — the same semantics, the values are JS module names or `PaperBrokerage`.

---

## 7. Live architecture: brokerage in JS, engine in C# step by step

### 7.1. Thread model in Node

```
main thread (transport)                         engine worker (worker_threads)
┌──────────────────────────────┐                ┌──────────────────────────────────────┐
│ modules/my-exchange.         │  MessagePort   │ dotnet.js + Lean.Node.wasm           │
│   brokerage.ts (LeanBrokerage)│ ──events────▶  │ BrokerAdapter (JS half of the wrapper)│
│  websocket / REST / reconnect│ ◀──commands──  │ the strategy's main.ts (via ClientLoader)│
│  state mirror: cash,         │                │ step loop: setInterval + onData      │
│  holdings, open orders       │  SyncBridge    │                                      │
│  command-*.json watcher      │ ◀─SAB/Atomics─▶│ C#: BrokerageJsWrapper, the engine   │
│  kill-switch on crash        │                │                                      │
└──────────────────────────────┘                └──────────────────────────────────────┘
```

Both threads are one `node` process on this machine.

- **Transport (main thread)**: the instance of the user's brokerage. Holds the connections, reconnects, maintains a state mirror (balance, positions, open orders) in order to answer the engine without the network. Watches `command-*.json` in the run folder and forwards the commands to the engine, writes `result-*.json`. If the engine worker crashes, the transport stays alive and executes the kill-switch (cancel open orders / notify); configurable.
- **Engine worker**: the wasm runtime, globals, the strategy, `BrokerAdapter` — a JS layer: events from the `MessagePort` → `[JSExport]` C#; `[JSImport]` calls from C# → commands to the transport.
- **Events transport → engine**: `tick`, `bar`, `orderEvent`, `orderIdChanged`, `accountChanged`, `message`, `disconnected`, `reconnected`, `optionAssignment`, `delisting`, `newBrokerageOrder`, `command`. Ticks are batched: one `postMessage` per batch, the payload is a `Float64Array` (`timeMs, symbolIdx, price, qty, bid, bidSize, ask, askSize, flags`) + the session's symbol table.
- **Commands engine → transport**: `placeOrder`, `updateOrder`, `cancelOrder`, `subscribe`, `unsubscribe`, `disconnect`. Fire-and-forget: the C# `PlaceOrder` returns `true` ("accepted for sending"), the result arrives as an `orderEvent` event (`Submitted`/`Invalid`/`Filled`) — this is how asynchronous brokerages behave in LEAN itself.
- **SyncBridge**: `SharedArrayBuffer` + `Atomics.wait`/`Atomics.notify` + `receiveMessageOnPort` (the `synckit` pattern). Only for calls where C# waits synchronously by the LEAN contract: `getCashBalance`, `getAccountHoldings`, `getOpenOrders` (startup and reconciliation after reconnection), `getHistory` (warm-up and `this.history()` from the strategy), `lookupSymbols`, `isConnected`. The transport answers from the mirror or via REST; the engine is stalled meanwhile.
- **Single-threaded mode** (`lean.json` key `node-single-thread: true`): the brokerage and the engine in one thread, without SAB — when all synchronous answers are available without the network (the mirror is filled before `liveStart`, history from `data/`). For debugging and paper.

### 7.2. The brokerage contract in TS (`LeanBrokerage`)

```ts
abstract class LeanBrokerage {
  static brokerageName: string;                       // value for --brokerage
  static options?: BrokerageOption[];                 // → CLI flags, env, lean.json keys
  constructor(settings: Record<string, string>) {}    // values of options
  abstract readonly name: string;
  abstract readonly accountBaseCurrency: string;
  abstract connect(): Promise<void>;                  // before the engine starts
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

  // push into the engine (implemented in the base)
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

The data provider (`modules/<name>.data.ts`, `--data-provider-live`/`--data-provider-historical`/`data download`) is the same base class without the order methods: `LeanDataProvider` with `subscribe/unsubscribe/emitTick/emitBar/getHistory/lookupSymbols`. One module may export a class that implements both (like LEAN brokerages that implement `IDataQueueHandler` + `IHistoryProvider`).

DTOs are flat JSON objects (C# handles do not cross the thread boundary): `SymbolSnapshot { value, id, market, securityType }` (`id` is `Symbol.ID.ToString()`, restored on the C# side via `SymbolCache`/`Symbol.Create`), `OrderSnapshot` — serialization of `Order` with LEAN's standard `OrderJsonConverter`, `TickSnapshot`, `BarSnapshot`, `CashAmount`, `HoldingSnapshot`, `HistoryRequest`. The `LeanBrokerage` base is responsible for the transport to the worker (`MessagePort`, tick batching, handling `SyncBridge` requests).

### 7.3. The C# side of live

- **`BrokerageJsWrapper : Brokerage, IDataQueueHandler, IDataQueueUniverseProvider`** — the abstract methods of `Brokerage` → `[JSImport] broker*`; `IDataQueueHandler.Subscribe(config, handler)` → `AggregationManager.Add(config, handler)` + `brokerSubscribe`; `[JSExport] pushTicks(batch)` → `new Tick(...)` → `AggregationManager.Update(tick)` → the "new data available" flag; `[JSExport] emitOrderEvent(...)` → `Order` by id from `algorithm.Transactions` → `OrderEvent` → the base's `OnOrderEvents` → `BrokerageTransactionHandler.HandleOrderEvents` → applied in `ProcessSynchronousEvents` on the next step; the remaining `emit*` → the `Brokerage` base's `On*`.
- **`NodeLiveDataFeed : LiveTradingDataFeed`** — `GetDataQueueHandler()` → `BrokerageJsWrapper`/`DataProviderJsWrapper`; `GetBaseDataExchange()` → `StepDataExchange`.
- **`NodeLiveSynchronizer`** — `TryGetTimeSlice(utcNow, out slice)` without blocking: a slice is assembled if data has arrived or `live-step-interval` has elapsed.
- **`NodeLiveRealTimeHandler : LiveTradingRealTimeHandler`** — without a thread, `Tick(utcNow)`.
- **`NodeLiveResultHandler : LiveTradingResultHandler`** — without a thread, `PumpOnce()`, statistics go to JS as a `status` event.
- **`NodeLiveSetupHandler : BrokerageSetupHandler`** — `BrokerageJsWrapper` or `PaperBrokerage` (`--brokerage "Paper Trading"`); `Connect()` is considered done (JS connected before `liveStart`); balance/positions/orders/warm-up — via `SyncBridge`; `--live-cash-balance`/`--live-holdings` → as in lean-cli, into the `live-cash-balance`/`live-holdings` config.
- **`BrokerageTransactionHandler`** — `ConcurrencyEnabled=false` → `OrderRequestProcessingPool.Synchronous`; no changes.
- **`NodeBrokerageMessageHandler : DefaultBrokerageMessageHandler`** — a reconnection deadline, checked on the step.
- **Commands** — `[JSExport] emitCommand(json)` → LEAN's `BaseCommandHandler` (the same `$type`s: `LiquidateCommand`, `OrderCommand`, `AddSecurityCommand`, `CancelOrderCommand`, `UpdateOrderCommand`, `QuitCommand`, user-defined `onCommand`) → the result into `result-<id>.json`.
- **`TimeProvider`** — `RealTimeProvider` (`DateTime.UtcNow` from the JS clock); for replay — `ManualTimeProvider`, time is set by JS (`liveSetTime(ms)`): a run of the live loop on historical data and reconciliation against the backtest.

### 7.4. The engine step (`[JSExport] liveStep(utcNowMs)`)

Called from the engine worker by `setInterval` with `live-step-interval` (250 ms by default) and, with `step-on-data=true`, immediately after `pushTicks`. Within one step:
1. `realtime.Tick(utcNow)` — scheduled events, trading day change, market hours.
2. `customExchange.PumpOnce()` — custom data and universe.
3. `brokerageMessageHandler.CheckDeadlines(utcNow)`.
4. `if (synchronizer.TryGetTimeSlice(utcNow, out slice)) algorithmManager.ProcessTimeSlice(slice)` — inside, as standard: `onData`, the transactions' `ProcessSynchronousEvents`, `results.ProcessSynchronousEvents`, `realtime.SetTime`.
5. `results.PumpOnce()`.
6. Return to the event loop. While the step is running, events accumulate in the `MessagePort`; ticks are not lost, only delayed.

Stopping: `quantlean live stop` → `command-<id>.json` with `QuitCommand` → `liveStop()` → `algorithmManager.SetStatus(Stopped)` → `End()` (`onEndOfAlgorithm`, final `PumpOnce`) → `brokerDisconnect()`; SIGINT in non-detached mode does the same.

---

## 8. Rules for porting application Python code to TypeScript

| Python (LEAN PEP8 API) | TypeScript (quantlean) |
|---|---|
| `from AlgorithmImports import *` | nothing: the CLI installs the globals |
| `class MyAlgo(QCAlgorithm):` | `export class MyAlgo extends QCAlgorithm {` |
| `self.add_equity("SPY", Resolution.MINUTE)` | `this.addEquity('SPY', Resolution.Minute)` |
| `def on_data(self, data: Slice):` | `onData(data: Slice) {` |
| `data[symbol]`, `data.bars[symbol]` | `data.get(symbol)`, `data.bars.get(symbol)` |
| `data.contains_key(symbol)` | `data.has(symbol)` |
| `self.portfolio.invested` | `this.portfolio.invested` |
| `self.schedule.on(self.date_rules.every_day(), self.time_rules.at(9, 30), self.rebalance)` | `this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(9, 30), () => this.rebalance())` |
| `self.history(symbol, 10, Resolution.DAILY)` → `DataFrame` | `this.history(symbol, 10, Resolution.Daily)` → `TradeBar[]` (DataFrame is not ported; `toColumns()` → `{time: Float64Array, close: Float64Array, ...}`) |
| `self.history[TradeBar](symbol, 10)` | `this.history(TradeBar, symbol, 10)` |
| `self.get_parameter("period")` | `this.getParameter('period')` (from `config.json` / `--parameter`) |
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
| `qb = QuantBook()` in research.ipynb | `const qb = new QuantBook()` in the REPL / `research.ts` |
| `pandas`/`numpy` in a strategy | not supported; typed arrays / any npm library |
| `lean live deploy --brokerage Binance --binance-api-key ...` | `quantlean live deploy --brokerage MyExchange --my-exchange-api-key ...` with a brokerage from `modules/` |

---

## 9. Order of work

### Phase 0 — baseline and skeleton
- Fork `QuantConnect/Lean`, tag `node-base` at commit `b07eecfc0dfcb1cf375acface16fa080288327cb`. All changes go to the `node` branch; upstream is not pulled in. lean-cli is only the argument specification (commit `fe67a7b`); its code is not forked.
- `dotnet workload install wasm-tools` (.NET 10 SDK), Node ≥ 20.
- An empty `Lean.Node` project (`browser-wasm`, `[JSExport] string Ping()`), `dotnet publish -c Release`, run `node boot.mjs` → `pong`. Verify `dotnet.js` under Node with the current SDK, `setModuleImports`, `byte[]` and `Date` in both directions, exceptions, running the same bundle in `worker_threads`.
- Criterion: interop works in both directions under Node on Linux, macOS, Windows from a single `runtime/`, on the main thread and in a worker.

### Phase 1 — the LEAN core compiles and links into wasm
- `Lean.Node` references Common, Algorithm, Algorithm.Framework, Indicators, Engine (+ Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Messaging, Queues, `RandomDataGenerator`.
- Python is removed entirely: `Common/Python/`, `AlgorithmFactory/Python/`, `Algorithm.Python/`, `Research/`, `Common/Data/UniverseSelection/UniversePythonWrapper.cs`, the Python part of `Engine/Results/Analysis`, `LiveCustomDataSubscriptionEnumeratorFactory.cs` are deleted; from ~110 files the overloads with `PyObject`, `Py.GIL()`, `PythonUtil`, `PythonActivator` are removed; from 969 generated files the empty `using` is stripped (sed); the `PackageReference QuantConnect.pythonnet` is removed from Common and Engine.
- `PublishTrimmed=false`.
- Criterion: `dotnet publish -r browser-wasm` without errors; the runtime starts in Node; `typeof(QCAlgorithm)`, `typeof(Engine)`, `typeof(Brokerage)` resolve.

### Phase 2 — backtest of a C# algorithm under Node without threads
- LEAN changes: `Engine.cs`, `AlgorithmManager.cs` (`Begin / ProcessTimeSlice / End`), `BaseResultsHandler.cs`, `Composer.cs`, `DataMonitor.cs`, `OS.cs`, `WeightedWorkScheduler.cs`.
- `NodeDataProvider`, `NodeObjectStore`, `NodeLogHandler`, `NodeResultHandler`, `NodeSetupHandler`, `[JSExport] init/runBacktest`; `lean.json` is passed to `Config` as is.
- `Data/` metadata goes into the bundle via `WasmFilesToIncludeInFileSystem`; market data comes from the host (`data-folder`).
- Test: `BasicTemplateAlgorithm` (C#) on the repository's `Data/`; the result in LEAN format; statistics = `ExpectedStatistics`.
- First measurement of speed and memory: interpreter vs AOT, `EmccMaximumHeapSize=4GB`, `WasmEnableSIMD`.
- Criterion: 10 regression C# algorithms produce the expected `ExpectedStatistics`.

### Phase 3 — the JS ↔ C# bridge
- `ObjectRegistry`, `Marshal`, `MemberResolver`, `[JSExport] call/get/set/construct/release`, `[JSImport] invokeCallback`.
- `AlgorithmJsWrapper`, `NodeSetupHandler.CreateAlgorithmInstance` → the wrapper.
- A minimal hand-written set of proxies (QCAlgorithm, Slice, TradeBar, Symbol, Resolution, Portfolio, Securities) — until the generator exists.
- Test: `BasicTemplate` in TS → the same statistics as the C#/Python original.
- Criterion: hooks are called, callbacks (`schedule.on`, `consolidate`) work, an exception in `onData` ends the backtest with a runtime error.

### Phase 4 — API generator, globals, camelCase
- `tools/ApiGen` → `api-manifest.json` + `types/globals.d.ts` (JSDoc from the XML docs).
- Proxy classes from the manifest; installation into `globalThis` + `Lean`; the hand-written set is removed.
- Duck-typing wrappers: `BaseJsWrapper<T>`, framework models, `JsIndicator`, `JsData`, `JsConsolidator`.
- Criterion: any public member of `QCAlgorithm` is accessible from TS with types; `tsc --noEmit` catches typos; 20 ported strategies compile and produce the expected statistics.

### Phase 5 — CLI and loader
- `ClientLoader` (Babel, `require` proxy, folder aliases, `.env`, `config/*.config`, `overrideModule`), strategy class detection, backtest worker with progress.
- Commands: `init`, `create-project`/`project-create`, `delete-project`, `backtest` (with `--output`, `--detach`, `--debug inspector`, `--parameter`, `--backtest-name`, `--lean-config`, `--verbose`), `logs`, `config get/set/list/unset`, `object-store *`, `library add/remove`, `report`, `research` (REPL + `--script`).
- Argument parsing: the command/option table is generated from a single description; `--help` matches the form of lean-cli's click output.
- Criterion: `quantlean init && quantlean create-project T && quantlean backtest T` on a clean machine produces results in `T/backtests/<ts>/` in LEAN format; `quantlean report` builds HTML; a strategy without LEAN imports compiles with `tsc` and is debuggable in the inspector.

### Phase 6 — Python → TS parity corpus (backtest)
- Ports from `Algorithm.Python/` (priority: those with a C# twin and `ExpectedStatistics`): 30 basic ones, then as needed. Each is a project in `tests/parity/<name>/` (lean-cli project structure) + expected statistics; the runner runs `quantlean backtest` in workers.
- Criterion: the statistics match the original; divergences are documented.

### Phase 7 — step-based live loop in C# (without an external brokerage)
- LEAN changes: `LiveSynchronizer.cs`, `LiveTradingRealTimeHandler.cs`, `BaseDataExchange.cs`, `DefaultBrokerageMessageHandler.cs`.
- `NodeLiveDataFeed`, `NodeLiveSynchronizer`, `NodeLiveRealTimeHandler`, `NodeLiveResultHandler`, `NodeLiveSetupHandler`, `NodeApi`, `NodeBrokerageMessageHandler`, `[JSExport] liveStart/liveStep/liveStop/liveSetTime/emitCommand`, a JS factory for custom live data.
- `BrokerageJsWrapper` for the data part (`AggregationManager` + `pushTicks`), `PaperBrokerage` as execution, `quantlean live deploy --brokerage "Paper Trading" --data-provider-live <module>`.
- Replay test: `modules/replay.data.ts` reads minute data from `data/` and pushes it with `ManualTimeProvider`; `BasicTemplate` in the live loop with `PaperBrokerage`.
- Criterion: the replay's trades and statistics match the backtest for the same period; scheduled events fire according to `ManualTimeProvider` time; `quantlean live stop` ends the algorithm with `onEndOfAlgorithm`.

### Phase 8 — brokerage in JS and live commands
- The `LeanBrokerage`/`LeanDataProvider` base: `MessagePort`, tick batching, `SyncBridge`, DTOs, `static options` → dynamic CLI flags (flag → env → `lean.json` → interactive prompt), `--environment` from `lean.json`.
- `BrokerAdapter` in the worker; `BrokerageJsWrapper` for the order and account part; `NodeLiveSetupHandler` via `SyncBridge`; order reconciliation after `emitReconnected`; `--live-cash-balance`/`--live-holdings`.
- The `live stop/liquidate/submit-order/cancel-order/update-order/add-security/command` commands via `command-<id>.json`/`result-<id>.json`; `--detach` with a pid file; kill-switch on the transport.
- Reference brokerage for tests: a paper brokerage in JS on top of a real public websocket quote stream (any exchange with an open stream) with simulated REST delays, failures and disconnects.
- Criterion: ticks reach `onData` with a delay ≤ `live-step-interval`; `marketOrder` → `Submitted` → `Filled` via `emitOrderEvent`; a disconnect → `onBrokerageDisconnect`, recovery → `onBrokerageReconnect` and reconciliation; a reconnection timeout stops the algorithm with a runtime error; `quantlean live submit-order` executes and returns `result-*.json`; a worker crash → kill-switch.

### Phase 9 — optimize, data generate, data download, build
- `optimize`: a port of Grid/Euler from `QuantConnect.Optimizer` to TS, a worker pool, `--optimizer-config`, `--constraint`, `--estimate`, results in `optimizations/<ts>/` in LEAN format.
- `data generate`: `RandomDataGenerator` in wasm via `[JSExport] generateData`.
- `data download`: `modules/<name>.data.ts` with `getHistory` → `LeanDataWriter` in wasm → zips into `data/`.
- `build`: `dotnet publish` of the fork + `ApiGen` → `runtime/`, `config set engine-runtime`.
- Criterion: `quantlean optimize` on `BasicTemplate` with one parameter produces a results table; generated data is read by a backtest; `data download` with the replay provider reproduces `data/`.

### Phase 10 — distribution
- `npm pack` → tarball; `npm install -g` provides `quantlean`. `runtime/` is built with `quantlean build` on the package developer's machine; the bundle is platform-independent — one built on Linux works on macOS/Windows.
- The AOT build as the default, the interpreter — `--debug local-platform`.
- Criterion: `npm install -g` + `quantlean init/create-project/backtest/live deploy` work on clean Linux/macOS/Windows without the .NET SDK.

---

## 10. Risks and limitations

- **Speed.** The Mono interpreter is an order of magnitude slower than JIT; AOT narrows the gap to a small multiple. Every `this.xxx(...)` from TS is marshaling at the boundary; keep hot paths in C# indicators/consolidators. Measurement is in phase 2.
- **Memory.** 4 GB per wasm instance. Large universes on minute data — several workers.
- **Single-threaded wasm.** A backtest is one synchronous call in a worker. In live, the step and `onData` execute in full; incoming events accumulate in the `MessagePort` — they are not lost but delayed; `this.history()` via `SyncBridge` blocks the worker. Mono GC pauses are stop-the-world, milliseconds. HFT — no; second/minute strategies — yes.
- **Experimental .NET 10 threads** are not used as the foundation.
- **Synchronous requests to the brokerage** (`getCashBalance`/`getAccountHoldings`/`getOpenOrders`/`getHistory`/`lookupSymbols`) block the engine worker; the transport must answer from the mirror where possible.
- **Reconnections and state.** The state mirror is the brokerage's responsibility; the engine reconciles open orders after `emitReconnected`; a fill that arrived during a disconnect must arrive as an event after recovery.
- **Precision.** `decimal` → `double`. A string channel if necessary.
- **DataFrame.** `History` in TS is an array of bars/columns; pandas code is rewritten by hand.
- **Loader via Babel+eval.** As in `@backtest-kit/cli`: error stacks require source maps (enabled in transpilation); ESM-only dependencies from `node_modules` are loaded via `config/alias.config` with an async factory; top-level `await` in the entry point is not supported (the entry point is a class, not a script).
- **Compatibility with lean-cli — by grammar, not by execution.** No Docker images or Jupyter; `research` is a REPL; `report` is its own HTML implementation; QC brokerages are not ported — each is written in JS against the `LeanBrokerage` contract.
- **Reflection.Emit** (fasterflect, CloneExtensions, protobuf-net) — works in the interpreter; under AOT it is interpreted. Trimming is postponed; the bundle is tens of MB.
- **Globalization/time zones.** ICU and TZDB enlarge the bundle; `InvariantGlobalization=true` requires checking parsing in LEAN. `DateTime.UtcNow` is the host clock.
- **Handle leaks.** `FinalizationRegistry` is non-deterministic; for long live sessions — an explicit `dispose()` on heavy objects and a counter of live handles.
- **Tool versions.** `dotnet.js` and the asset format change between major .NET versions; `global.json` pins the patch version of the .NET 10 SDK.

---

## 11. Repository structure (the fork's `node` branch)

```
Lean/                       # fork, tag node-base = b07eecfc
  Common/ Algorithm/ Engine/ Brokerages/ ...   # the core with targeted changes for wasm, without Python
  Lean.Node/                # C# browser-wasm project
    Bridge/ObjectRegistry.cs Marshal.cs MemberResolver.cs Exports.cs Imports.cs
    Wrappers/AlgorithmJsWrapper.cs BaseJsWrapper.cs <Model>JsWrapper.cs JsIndicator.cs JsData.cs JsConsolidator.cs
    Providers/NodeDataProvider.cs NodeObjectStore.cs NodeLogHandler.cs NodeResultHandler.cs NodeSetupHandler.cs NodeApi.cs
    Live/BrokerageJsWrapper.cs DataProviderJsWrapper.cs NodeLiveDataFeed.cs NodeLiveSynchronizer.cs NodeLiveRealTimeHandler.cs
         NodeLiveResultHandler.cs NodeLiveSetupHandler.cs NodeBrokerageMessageHandler.cs StepDataExchange.cs LiveExports.cs CommandExports.cs
    Tools/DataGeneratorExports.cs
    Lean.Node.csproj        # browser-wasm, WasmFilesToIncludeInFileSystem=Data/**
  tools/ApiGen/             # generator of types/globals.d.ts + api-manifest.json
  quantlean/                  # npm package quantlean
    package.json
    bin/quantlean.mjs
    lib/cli/<command>.mjs   # init create-project delete-project backtest live/* research optimize report logs config object-store library data/* build
    lib/loader/client-loader.mjs resolve.mjs alias.mjs babel.mjs globals.mjs
    lib/engine/boot.mjs proxies.mjs marshal.mjs worker.mjs step.mjs
    lib/live/brokerage.mjs data-provider.mjs adapter.mjs sync-bridge.mjs commands.mjs
    types/globals.d.ts live.d.ts
    api-manifest.json
    sample-data/
    runtime/                # dotnet publish artifact (not stored in git)
    tests/parity/<name>/    # ports of Algorithm.Python as lean-cli projects with expected statistics
    tests/live/replay.test.mjs mock-exchange.test.mjs commands.test.mjs
```