# Architecture decisions and deviations from PLAN.md

Each decision: what the plan said, what was done, why.

## ADR-1. File I/O: NODERAWFS instead of `readFile/writeFile` host functions

**Plan (§4.1, §4.2):** `NodeDataProvider`/`NodeObjectStore` via `[JSImport] readFile/writeFile/listDir`, `Data/` metadata into the virtual FS via `WasmFilesToIncludeInFileSystem`.

**Done:** the native part of the runtime is relinked with the Emscripten flag `-sNODERAWFS=1` (`WasmBuildNative=true`, `EmccExtraLDFlags`). In this mode `System.IO.File/Directory/FileStream` inside wasm access the Node file system directly: `Directory.GetCurrentDirectory()` = `process.cwd()`, absolute and relative host paths work as is, zip is read via `System.IO.Compression`.

**Consequences:** `DefaultDataProvider`, `LocalDiskMapFileProvider`, `LocalDiskFactorFileProvider`, `LocalObjectStore`, `MarketHoursDatabase.FromDataFolder()`, `SymbolPropertiesDatabase`, result writing in `BacktestingResultHandler.SaveResults`, `Config` reading — all of this works without a single change and without duplicating the format. `data-folder` in `lean.json` points at the real folder. The limitation is Node only (not the browser), which is the project's goal anyway. Verified on Linux; Windows paths need verification in Phase 10.

## ADR-2. pythonnet is not removed from the build (for now)

**Plan (§3, Phase 1):** remove Python from ~110 files and 969 generated files, drop `PackageReference QuantConnect.pythonnet`.

**Done:** `QuantConnect.pythonnet` is a purely managed assembly (`Python.Runtime.dll`, ~500 KB); it compiles to `browser-wasm` without changes and is inert as long as nobody calls `Py.GIL()`/`PythonEngine`. On the backtest/live paths for `Language.CSharp` this does not happen.

**Why:** zero changes instead of a thousand files; the patch series against upstream stays small and manageable. Removal remains possible later (bundle size, startup time) but is not a precondition for things working. Risk: an accidental call of a Python overload from a TS proxy — ruled out by the API generator (Phase 4), which does not export members with `PyObject` in the signature.

## ADR-3. The fork as a patch series on top of a pinned commit

**Plan (§9, Phase 0):** fork `QuantConnect/Lean`, tag `node-base`, branch `node`.

**Done:** upstream is cloned at `b07eecfc` into `lean/upstream/` (gitignored), changes are stored as `lean/patches/*.patch` and applied by a script; `Lean.Node` references the upstream projects via `ProjectReference` with relative paths (`$(LeanRoot)`). A separate fork repository under the `quantlean` organization can be created later without changing the structure — the patches land on the `node` branch as commits.

**Rule for upstream changes:** all behavior changes go under `OperatingSystem.IsBrowser()` (a runtime check, not `#if`), so that the same source builds and works in regular .NET without changes. The full list is in [04-lean-patches.md](04-lean-patches.md).

## ADR-4. Single-threading: inline instead of threads, a "pump" instead of background loops

Every place where LEAN starts a thread or waits for another thread (`Isolator`, the result thread, `WeightedWorkScheduler` subscription workers, `DataMonitor`) is replaced in the browser runtime with a synchronous call on the same thread:

- `Isolator.ExecuteWithTimeLimit` → `codeBlock()` inline (time/memory limits are not enforced — the JS side enforces them via the worker timeout and `worker.terminate()`).
- The result thread → `DrainMessages()` + `Update()` are called from `ProcessSynchronousEvents` (every time slice) and from `Exit()`.
- Subscription data pumping (`SubscriptionUtils.CreateAndScheduleWorker`) → `SynchronousProducerEnumerator`, which pulls from the enumerator stack on demand with the same filtering/price-scaling logic as the worker.
- `Composer` → scanning `AppDomain.CurrentDomain.GetAssemblies()` instead of the `*.dll` folder; `Lean.Node` forces loading of all LEAN assemblies before the first access and is marked `[assembly: ComposerPluginAssembly]`, so that its `Node*` classes are found by name from `lean.json`.

## ADR-5. Process lifecycle is on the JS side

One wasm instance = one `worker_thread` = one assignment (backtest, catalog, later a live session). After completion the worker is always `terminate()`d: LEAN timers (`ZipDataCacheProvider`, `LocalZipMapFileProvider`) in single-threaded wasm move into the Node event loop and otherwise keep the process alive (observed: the process did not exit after the result was ready). The assignment timeout is also on the JS side.

## ADR-6. Configuration: a `config` file next to the results, as in lean-cli

JS merges `lean.json` → environment → the project's `config.json` → CLI flags into one object (`lib/engine/config.mjs`), writes it to `<output>/config` and passes the path to `Init(configPath)`; C# does `Config.SetConfigurationFile(path); Config.Reset(); Globals.Reset()`. This guarantees that the `config.json` of a lean-cli project in the current folder will not accidentally be read by LEAN as its own config.

## ADR-7. HTTP from wasm: a synchronous helper on a worker + Atomics.wait, `HttpClientFactory` as the substitution point

`HttpClient` in browser-wasm works on top of `fetch` and only asynchronously, while LEAN calls HTTP synchronously: `IDownloadProvider.DownloadBytes` (`RemoteFileSubscriptionStreamReader`, `QCAlgorithm.Download`), `HttpClient.SendAsync(...).Result` in signal exports (vBase, Collective2, Numerai, CrunchDAO), `DownloadData`, `RestSubscriptionStreamReader`, `LiveOptionChainProvider`. On the single thread, `.Result` of an unfinished task will never complete.

**Decision (two parts).**

1. *The host answers synchronously.* `lib/engine/sync-http.mjs`: a helper `worker_threads` thread does the `fetch`, the calling thread parks in `Atomics.wait` on a shared `Int32` and takes the response via `receiveMessageOnPort` (the same synckit pattern as the brokerage's `SyncBridge`). The thread is created on the first request, is `unref`'d, and lives until the end of the process (or of the engine worker); Node allows `Atomics.wait` on the main thread too (the `research` REPL). The first version (Phase 2) spawned a `node -e fetch…` process for every download (~1 s); now a request costs milliseconds, and the download code (`download.mjs`) is a thin wrapper over `requestSync`. Host functions: `download(url, headersJson, user, pass) → Uint8Array` (GET, an empty array on error — LEAN retries in `DownloadBytesWithRetry`) and `httpRequest(method, url, headersJson, body) → JSON {status, statusText, headers, body base64} | {error}`.

2. *The engine's `HttpClient` goes through the host.* `Common/Util/HttpClientFactory.cs` (`HandlerFactory`, `Create()`) is added to upstream: without a factory it is `new HttpClient()`, the behavior of regular .NET does not change. The `new HttpClient()` sites in code that compiles into the engine are switched to `HttpClientFactory.Create()` (patches `BaseSignalExport`, `Extensions.DownloadData`, `RestSubscriptionStreamReader`, `LiveOptionChainProvider`). `Runtime.Initialize` sets the factory to `Providers/NodeHttpHandler : HttpMessageHandler`, whose `SendAsync` returns an already completed task: the request body is read from memory (`ReadAsByteArrayAsync` for `StringContent`/`FormUrlEncodedContent`/`ByteArrayContent` completes synchronously; a streaming body is a `NotSupportedException`), the response is assembled from the host's JSON (`content-encoding`/`transfer-encoding`/`content-length` are dropped — `fetch` has already decompressed the body). Network errors and timeouts are `HttpRequestException`; HTTP error statuses are a regular response, as with the real client.

Rejected: substituting the JS `fetch` under `BrowserHttpHandler` (it is asynchronous anyway), multi-threaded wasm (ADR-1), manual `Send` at every site in LEAN (there are many, and they are in different assemblies).

Along the way, `VBaseSignalExport` computes the SHA3-256 of the collection name with the managed implementation `Common/Util/ManagedSha3.cs` (Keccak-f[1600], like `ManagedMd5`): in browser-wasm `SHA3_256.IsSupported == false`. This removed the only C# known failure (`VBaseSignalExportDemonstrationAlgorithm`, C# and TS).

Limitation: responses are fully buffered in memory (no streaming reads) — for LEAN's data this is the norm anyway (`DownloadBytes`).

## ADR-8. ApiGen is a Node script on top of reflection in wasm, not a separate .NET application

PLAN.md §4.2 envisioned `tools/ApiGen` as a .NET console. It was done differently: `Interop.ApiManifest()` (C#, `Bridge/ApiManifest.cs`) returns a reflective dump of the public API directly from the wasm runtime, and `scripts/gen-api.mjs` turns it into `api-manifest.json` and `types/globals.d.ts` (`scripts/lib/emit-dts.mjs`, JSDoc from the XML docs via `scripts/lib/xmldoc.mjs`). Reasons: (1) a single source of truth — the same assemblies and the same `TypeRegistry` as in the runtime, so the global names in the typings and in `installGlobals` match by construction (this is checked by `tests/typings`); (2) no second target runtime (.NET for linux-x64) is needed in the build; (3) the naming rules (camelCase, constants, `QCSymbol`) live in one JS module next to the bridge.

Typing rules: members are camelCase (acronyms as a whole: `EMA → ema`, `OHLCBar → ohlcBar`); static constants (`static readonly`/`const` fields, static get-only properties) keep the C# name (`Market.USA`, `TimeZones.NewYork`, `Field.Close`); enums are `declare enum` with C# member names; overloads are TS overload signatures, generic methods have two forms (with an explicit `ManagedType<T>` as the first parameter and without it); a parameter of type `Symbol` also accepts `string`/`Security` (all `op_Implicit` sources from the manifest); `Nullable<T>` → `T | null`; collections in parameters are `Iterable<T>`, in results `Enumerable<T>`/`ManagedList<T>`/`ManagedDictionary<K,V>`; `DateTime` → `Date`; `TimeSpan` is a class from the prelude. A derived class in C# freely hides/extends the base class's overloads — in TS a derived member must accept everything the base one accepts, so the generator mixes the inherited overloads into the group, and a property hidden with a different type is not redeclared. The file compiles with `tsc --strict` without errors (`skipLibCheck: false`).

## ADR-9. Inheriting managed types from JS: emitted subclasses, not hand-written `*JsWrapper`s

PLAN.md §4.3 envisioned a set of duck-typing wrappers (`JsIndicator`, `JsData`, `JsConsolidator`, model wrappers) modeled on LEAN's `Python*Wrapper`. It was done differently: `class X extends ManagedType` produces a real subclass via `System.Reflection.Emit` at runtime ([06-bridge.md](06-bridge.md), "JS subclasses"). Reasons: (1) `Reflection.Emit` with method bodies works in browser-wasm (verified by probes), (2) one mechanism covers all extensible types — framework models, indicators, custom data, consolidators, brokerage/fee/execution models — without writing and maintaining a wrapper for each, (3) the engine sees an ordinary C# object, so `Clone()`, `Activator`, `TypeMapping`, `ImplementsStreamReader()` and the other reflective places in LEAN work as they do for C# types. Hand-written base classes remain only where the Python wrappers change the contract: `JsData` (an independent `EndTime`, like `PythonData`) and `JsIndicator` (the `update` hook, `warmUpPeriod`, like `PythonIndicator`). The price: sealed types cannot be extended (just as in C#), and only virtual members are overridable — a statically typed analogue of Python duck typing, but without "duck" wrappers that diverge from upstream.

## ADR-10. CLI: an own declarative parser and a Babel loader; `--debug inspector` via a child process

**Plan (§5, §6):** a ClientLoader on Babel with a `require` proxy; a table of commands/options from a single description, `--help` in click form; strategy debugging in the inspector.

**Done:** the parser `lib/cli/args.mjs` (≈200 lines) instead of `commander`: a table `{ name, args, options, commands, action }` yields both the parsing and the help text, exactly reproducing click's layout (`Usage: … [OPTIONS] COMMAND [ARGS]...`, description indentation, aligned `Options:`/`Commands:` columns, `Try '… --help' for help.` + `Error: …`, exit 2). `commander` formats help differently and does not support `nargs: 2` for `--parameter NAME VALUE`. The loader is Babel 8 (`preset-env`, `preset-typescript`, `preset-react`) + `vm.compileFunction`; the "strip types only" options (Node `--experimental-strip-types`, `amaro`) were rejected: they do not support enums/parameter properties/`.tsx`, do not give a single path for CJS/ESM/TS, nor a controlled `require`.

**Debugging:** `worker_threads` with `--inspect-brk` does not expose the inspector port externally, so with `--debug inspector` the engine is started in `child_process.fork` with `--inspect-brk=9229`; the assignment executor is shared (`lib/engine/job.mjs`), the message protocol is the same as the worker's. In normal mode the worker remains: guaranteed termination (`terminate`) and no second process.

**Typings without installing the package into the project:** `exports["./types/globals"]` in `package.json` + a `node_modules/quantlean` link in the workspace, created by `init` — this way `"types": ["quantlean/types/globals"]` from the plan also works for a globally installed CLI.

## ADR-11. The parity corpus is built by a draft translator, not by manual translation and not by "Python in wasm"

**Plan (§8):** port 300+ Python algorithms to TS by the porting table; statistics are compared with C#.

**Options:** (a) translate every file by hand — the 8 ports of Phases 3–4 took 20–40 minutes per algorithm, for 344 that is weeks, and every systematic error (a member name, a keyword argument) repeats in every file; (b) run Python in wasm (Pyodide/pythonnet) — not the project's goal (strategies in TS), and pythonnet does not work in browser-wasm; (c) **a draft translator on `ast`** (`scripts/py2ts.py`) that knows the API from `api-manifest.json`, plus a small Python runtime for the ports (`tests/parity/_prelude/py.ts`).

**Decision:** (c). The translator is part of the development process, not of the product: it yields readable TS that is edited by hand where needed, and, most importantly, turns every systematic error into a fix in one place with regeneration of the whole corpus. A side effect: the corpus systematically finds holes in the bridge and ApiGen (nested types, protected virtual) that a manual port would have worked around. The ports remain ordinary TS files: the test runner and the package user do not see the translator.

**Boundaries:** numpy/pandas algorithms (20 of 344) are not translated automatically; what they mean — `history()` as a DataFrame — is expressed in TS via managed enumerations and `py.sorted/py.np`, otherwise it goes into known failures with a reason.

## ADR-12. The live loop is paused via an `async/await` gate, not rewritten as a state machine

**Plan (§7.4):** split `AlgorithmManager.Run` into `TryGetTimeSlice`/`ProcessTimeSlice`, so that the host invokes processing of one slice per step.

**Options:** (a) extract the loop body into a "process slice" method — that is ~500 lines of upstream code with a dozen `return`/`break` inside `catch`, local variables carried between iterations and `Stream()`; a duplicate or a deep rearrangement that is painful to carry along when updating LEAN. (b) spin the loop on a separate thread — there are none in browser-wasm. (c) make `Run` asynchronous and wait where `LiveSynchronizer` would have waited on `ManualResetEventSlim`: the synchronizer returns `null`, the loop `await`s `Func<Task> WaitForDataAsync`, the host completes a `TaskCompletionSource` per step.

**Decision:** (c). The `AlgorithmManager` patch — a `Run` → `RunAsync` wrapper, the hook and the `null`-slice branch (15 lines); `Engine.Run` → `RunAsync` with `await` instead of `Isolator` in the browser. In Mono's single-threaded runtime the continuation of `TaskCompletionSource.SetResult` runs inline, so `LiveStep()` synchronously drives the loop to the next pause and returns the state; if the continuation were scheduled onto a queue, `LiveStep` would return `Task<string>` and JS would await a Promise — the current host contract allows this. For .NET outside the browser nothing changes: `Run` blocks waiting for `RunAsync`, and a `null` slice without the hook means the end of the stream (as in LEAN today).

**Consequences:** the order of operations inside a slice is entirely upstream's (trade parity with the backtest in `tests/live` is a direct consequence); `LiveSynchronizer`, `LiveTradingDataFeed`, `LiveTradingResultHandler` are reused by subclasses, not copies; the price is the semantics "one step = all accumulated slices until the pause", which must be kept in mind when implementing `step-on-data` and commands (they run between slices, see 09-live.md).

## ADR-13. The live data source is a separate JS module (`--data-provider-live`), not part of the JS brokerage

**Plan (§7):** `BrokerageJsWrapper` for the data part (`AggregationManager` + `pushTicks`).

**Decision:** data goes through `NodeDataQueueHandler : IDataQueueHandler` (the same interface and `IDataAggregator` as LEAN's brokerages), and the JavaScript side is a `LeanDataProvider` from `quantlean/live`, selected with `--data-provider-live <module>` as in lean-cli. Reasons: paper trading on a third-party feed (replay, CSV, a quote websocket without a brokerage) is the main scenario of Phase 7 and does not require a brokerage; the replay provider simultaneously serves as a parity test; the `pushTradeBars/pushQuoteBars/pushTicks` contract + a manual clock is easier to verify separately from execution. The Phase 8 JS brokerage implements the same provider contract when it is also the data source.

## ADR-14. The JS brokerage lives in a separate worker, LEAN's blocking calls go through SyncBridge, orders are asynchronous

**Plan (§7.1):** the brokerage on the main thread, `MessagePort` + `SharedArrayBuffer`/`Atomics` for synchronous calls, a kill switch when the engine crashes.

**Options for where the brokerage lives:** (a) on the engine thread — then there is nobody to answer `GetCashBalance`/`GetOpenOrders`/`GetHistory`: the thread is busy in an `Atomics.wait` on itself; one would have to require a pre-populated mirror from the brokerage and forbid history from the brokerage. (b) on the CLI main thread — as in the plan; but with `--debug inspector` the engine is a separate process, and there is no shared memory with the main thread. (c) a separate transport worker, created by whoever can: the engine worker's parent (the main thread) in normal mode, the engine process itself under the inspector.

**Decision:** (c). The same `transport-worker.mjs`, the same pair of ports (`eventPort` for events/data/commands, `syncPort` + `SharedArrayBuffer` for SyncBridge); the adapter in the engine does not know who created the transport. The kill switch is the responsibility of the transport's creator: `runEngineJob` sends `killSwitch` when the worker exits without `done` and waits up to 15 s.

**Orders:** `PlaceOrder/UpdateOrder/CancelOrder` return `true` immediately, the outcome comes as events (`Invalid` on `false`/exception). This is the semantics of LEAN's asynchronous brokerages and the only one compatible with a single-threaded engine: a synchronous answer would require a SyncBridge per order and would block the step on a network round trip. The consequences are fixed in the engine: `NodeBrokerageTransactionHandler` processes requests at the moment of submission (without waiting for the pool), `MarketOrderFillTimeout = 0` (LEAN's 5 s wait for a fill would kill the event loop through which the fill arrives). For the strategy: `onOrderEvent` is always on the next step, `marketOrder(...).status` right after the call is `Submitted`/`New`, not `Filled`.

**Data:** the brokerage is the same `LeanDataProvider` contract (ADR-13); from the transport, pushes go through `RemoteEngine` with batching per event loop turn and transfer of `Float64Array`. `--data-provider-live` optionally replaces the brokerage's data (for example, paper trading on a third-party feed through a real brokerage).

## ADR-15. The optimizer is a JS port on top of a pool of engine workers; the data tools are in wasm

**Plan (§9, Phase 9):** `optimize` — a port of Grid/Euler from `QuantConnect.Optimizer` to TS with a worker pool; `data generate` and `data download` — LEAN code (RandomDataGenerator, LeanDataWriter) in wasm.

**Optimizer.** The alternative — running the C# `LeanOptimizer` inside wasm and invoking backtests from there — runs into single-threading: LEAN's optimizer waits for results from other processes and keeps a pool of parallel backtests, while one wasm instance hosts one engine. So the strategies and the orchestration are ported to JS (`lib/optimizer`, line by line from the C#), and the backtests are ordinary `runBacktest`s in worker threads, one wasm per backtest. The output format is lean-cli/`Optimizer.Launcher` (`optimizer-config.json`, `log.txt` with the same phrases, a folder per backtest with `algorithm-id = backtestId`). `decimal` is replaced by rounding to the precision of `min`/`step`. `OptimizationAnalysis` (clusters/slices) is not ported — lean-cli does not display it.

**Data tools.** `RandomDataGenerator` and `LeanDataWriter` are LEAN business logic with file formats; rewriting it in JS is not worth it; they are compiled into `Lean.Node` (the ToolBox sources are included in the csproj without the console program) and invoked by `[JSExport]`s in the same engine worker as the backtest, with a temporary config (only `data-folder` is needed). The price is two upstream patches under `IsBrowser()` (inline writing instead of `Task.Run`, `MaxDegreeOfParallelism = 1`) and manual initialization of the map/factor providers (`EnsureProviders`), which in the engine is done by `Engine.Run`. The data source for `download` is the same `LeanDataProvider` with `getHistory`, the Phase 8 brokerage history contract: one module type for the live feed, brokerage history and data download.

**build.** `quantlean build` is a thin wrapper over `dotnet publish` + `scripts/gen-api.mjs`; the runtime can only be built from a checkout with `lean/upstream` (the npm package does not carry the LEAN sources), so the command checks for `Lean.Node.csproj` and `upstream/Common/QuantConnect.csproj` and suggests `scripts/apply-patches.mjs`.

## ADR-16. The runtime inside the npm package, the interpreter instead of AOT

**Plan (§9, Phase 10):** `npm install -g` yields a working `quantlean` without the .NET SDK; AOT as the default mode.

**Runtime in the tarball.** The alternatives — downloading the bundle in `postinstall` from GitHub Releases (breaks behind a proxy/offline, needs release infrastructure) or building on the user's machine (needs the SDK — contradicts the goal). A tarball with `runtime/` (20.7 MB compressed) was chosen: a single `npm install`, reproducible, no network steps after installation. The price is the package size and the fact that `runtime/` is built only on the maintainer's machine (`npm run build:runtime`), so the `prepack` hook `scripts/check-dist.mjs` does not allow publishing the package without the runtime or with stale typings. `runtime/docs/*.xml` are excluded: they are needed only by ApiGen.

**Interpreter.** AOT (`RunAOTCompilation=true`) is postponed: publishing grows from ~2 minutes to tens of minutes and requires the Emscripten toolchain, `dotnet.native.wasm` grows many times over (package >100 MB), and the gain on real strategies has not been measured — the backtest bottleneck right now is the JS↔C# bridge on every `onData`, not IL execution. Worker startup of 250 ms and the whole regression corpus passing on the interpreter are recorded in 05-worklog. The decision is revisited when measurements appear: the switch is a csproj property in `quantlean build`, the package format does not change.

**Typings.** LEAN globals are available to the editor via `node_modules/quantlean` → a symlink to the installed package (done by `init`) and `"types": ["quantlean/types/globals"]` in the project's `tsconfig.json`; at runtime the symlink is not needed.

## ADR-17. research is a wasm REPL in the CLI process; report is the LEAN template + SVG on JS; object-store and library work without the engine

**research.** The plan: "a Node REPL with the same globals and `QuantBook`". Options: (a) a Jupyter kernel (tslab) — out of scope; (b) a REPL on the main thread with wasm — chosen: `bootRuntime` works on any thread, `installGlobals` provides the same globals as a strategy has, QuantBook is a C# object through the bridge. The price: `Research/*.cs` are compiled into Lean.Node (not a project reference — it pulls in Plotly.NET/F#), a QuantBook patch under `IsBrowser()`, the Node system handlers are passed via the config (QuantBook builds them from `Config`), an explicit `process.exit` (the runtime holds timers). TypeScript in the REPL goes through the same Babel transpiler that loads strategies; `await` in a line is an async wrapper without preserving declarations.

**report.** The plan: "the HTML is built on JS from the LEAN result". So that the report looks like lean-cli's, LEAN's own `template.html`/`report.css` are taken (Apache-2.0, NOTICE in `lib/report/assets`), and the matplotlib PNGs are replaced by inline SVG in the same `<img src>`. The KPI formulas follow `ReportElements/*`; `PortfolioLooper` (a mini-engine that reconstructs the portfolio from orders and price history for leverage/exposure/asset allocation) is not ported — instead, the series the engine already writes into the result are used (`Portfolio Margin`, `Exposure`, `Assets Sales Volume`). This deviation is documented in 13.

**object-store / library.** The store is files in `storage/` (the `LocalObjectStore` layout, the same folder as the engine's), the library is an npm package in the project's `package.json`, which `ClientLoader` already knows how to resolve; both commands work without the engine and without the network (except `npm`).

## ADR-18. Consolidators from JS: `JsConsolidator` for "from scratch", a subclass of a LEAN consolidator for "on top", `ref` parameters as in pythonnet

PLAN.md §4.3 named a `JsConsolidator` wrapper. Per ADR-9 subclasses are made by emission, so a consolidator *on top of an existing one* (`class X extends QuoteBarConsolidator` with `update`/`scan`) worked before too — except for the call `aggregateBar(ref workingBar, data)`: the resolver rejected methods with `ref` parameters (only `out` was supported). Now `ref` behaves as in pythonnet: the value is passed in and returned in the result tuple (`[this.pending] = this.aggregateBar(this.pending, data)`); in the `.d.ts` such methods return `[T]`.

A consolidator *from scratch* is `JsConsolidator : WindowBase<IBaseData>, IDataConsolidator` in `Api/JsBases.cs`, a mirror of `PythonConsolidator`: writable `consolidated`/`workingData`/`inputType`/`outputType`, virtual `update`/`scan`/`reset`/`dispose`, the `dataConsolidated` event and a public `onDataConsolidated(bar)` (fills the window before the event, `consolidated` after it, like `ConsolidatorBase`). A direct implementation of the interface rather than inheriting `ConsolidatorBase`: there `WorkingData`/`InputType`/`OutputType` are abstract get-only properties, and an override cannot add a setter, while a JS class finds it convenient to write `this.workingData = bar` (the Python example does the same). Registered on an indicator (`registerIndicator(symbol, sma, consolidator)`), such a consolidator works like any `IDataConsolidator`.

## ADR-19. Dataset import: parsing of common formats on JS, writing only via `LeanDataWriter`

The user asked to accept datasets not in the LEAN layout but in CSV, JSON and Parquet. Alternatives: (a) an own writer of LEAN zip/CSV on JS; (b) a converter into a `getHistory` provider; (c) parsing on JS and writing through the existing `download` path (`WriteData` → `LeanDataWriter`). (c) was chosen: price scaling, file names, the data time zone, merging with existing files and all the special cases (`Hour`/`Daily` in one file per symbol, intraday by day, tick files) remain with LEAN and match `download` byte for byte; JS is responsible only for what LEAN lacks — reading the formats and normalizing columns/time. (a) would duplicate `LeanData.GenerateLine`/`GenerateZipFilePath` with all the branches by security type, (b) would require the user to write a module for the sake of a file.

The normalization rules are minimal and predictable: column roles by normalized name with an explicit `--map`, the kind of data from the columns with an explicit `--data-type`, time without an offset is wall-clock time in the time zone of the symbol's *data* (so the daily date "2013-10-07" from a Yahoo export lands on the same day as in LEAN's files; UTC Unix/`Z`/Parquet `Date` timestamps are absolute). Adjusted series (`Adj Close`) are deliberately ignored: LEAN adjusts prices with factor files, the import does not create them, and this is documented as a limitation. Parquet is `hyparquet` (pure JS, no native dependencies, suitable for `npm install -g` without a toolchain), not `parquetjs`/`duckdb`.

Addendum (compression, Excel, JSONL, streaming mode): file reading is an asynchronous iterator of batches `readBatches`, identical for all formats, so that memory is bounded by `--batch-rows` rather than by the file size; writing is in the same batches (`Overwrite` only for a symbol's first batch, `Merge` afterwards). Excel is read by an own Office Open XML reader on top of the zip code that already existed: both npm libraries (`xlsx` 0.18.5, `exceljs`) bring unresolved security advisories and megabytes of dependencies, while reading cells is a small task; Excel dates have no time zone and pass as `WallClock`, i.e. by the same rules as strings without an offset. `.gz` is `zlib` in the same stream; only over text formats.

## ADR-20. Testnet is a brokerage setting, not a CLI mode; the step line comes from the thread that holds the loop

An exchange sandbox differs from the production loop only in addresses and keys, so it is expressed through the already existing `static options` mechanism: the class declares `static testnet = true` (and, optionally, `static endpoints`), and the CLI adds an implicit boolean `testnet` setting with the usual order flag → env → lean.json. A separate "mode" in `LIVE_BROKERAGES`/the engine config is not needed: LEAN knows nothing about sandboxes, for it this is the same `JsBrokerage`. The `--testnet` flag on a brokerage without a declared sandbox is an error, not silent ignoring: the user must know exactly where the orders will go. The paper brokerage is excluded for the same reason.

`--verbose` became the liveness signal of all three flows (backtest, paper, live). In a backtest the wasm thread is fully occupied by the `AlgorithmManager` loop, and JS does not get control until the end of the run, so the step line is printed from C# (`NodeBacktestingResultHandler` on top of `ProcessSynchronousEvents`, called from the loop on every portion of data). In paper/live the loop is driven by `LiveDriver` on JS, and the line is printed there from the `LiveStep()` state. A shared `step-log`/`step-log-interval` key in the config rather than an output filter: the `Trace` level is visible anyway, and extra lines without a request are not needed.

## ADR-21. One file name resolution rule for the loader and the CLI

The Babel loader (ADR-10) accepted only the exact name, the name plus an extension and a folder's `index.*`, while the CLI searched `modules/*.brokerage.*`, `modules/*.data.*` and `config/*.config.*` with its own extension lists. A strategy written "as for tsc" (`import './util.js'` with a `util.ts` file) did not load, and the behavior depended on who was looking for the file. The solution is the module `lib/loader/resolve.mjs` with the candidate list `GET_EXT_VARIANTS_FN` from `@backtest-kit/cli` (barrel → as written → without the extension; extensions `.cjs .mjs .ts .tsx .mts .cts .js .jsx .json`), through which all file lookups go: ClientLoader, configs, brokerage/data modules, the strategy file in `backtest <file>` and the Node `require` hook. The order is taken from backtest-kit wholesale, including the priority of a barrel folder over a file of the same name, so that projects move between tools without changes; there is one departure — only a known extension is stripped, otherwise `data.v2` would be looked up as `data`.

The Node hook (`Module._extensions['.ts']` + retrying `_resolveFilename` over the variants) is added so that code ClientLoader does not execute itself (dependencies from `node_modules`, `createRequire`) sees TypeScript the same way. It is idempotent and is installed by the loader constructor, i.e. only inside CLI processes.


## ADR-22. One name, `quantlean`, for the package, the command, environment variables and markers

**Context.** The project name takes part in module resolution (loader aliases `import ... from 'quantlean'`, `'quantlean/live'`, the `node_modules/quantlean` link for typings, `"types": ["quantlean/types/globals"]` in the `tsconfig.json` template, the global installation path in `runtime-path`), in the command name, environment variables, the user config folder and the bridge's internal markers. While the package is unpublished, renaming costs nothing; after publication every second spelling would have to be maintained as an alias.

**Decision.** Exactly one name, no aliases: the package `quantlean`, the command `quantlean` (`bin/quantlean.mjs`), the variables `QUANTLEAN_HOME`, `QUANTLEAN_RUNTIME`, `QUANTLEAN_DOTNET`, `QUANTLEAN_BROKERAGE_SETTINGS`, the folder `~/.quantlean`, the markers `Symbol.for('quantlean.handle')` etc., help and error texts, documentation, the examples' README, `PLAN.md`. The loader resolves `quantlean`, `lean` and `AlgorithmImports` (the spelling from LEAN's Python algorithms); `LIVE_ALIASES` in `lib/live/exports.mjs` is a single object `{ 'quantlean/live' }`, which all substitution sites use instead of copies of the literal. The root `index.mjs`/`types.d.ts` are the real package entry: from `import('quantlean')` outside a strategy, `LeanDataProvider`, `LeanBrokerage`, `readZipEntries`, `readLeanCsv`, `LIVE_EXPORTS`, `name`, `version` are available.

**Consequences.** The pre-publication rename was carried out across the whole repository (code, tests, docs, examples, C# and patch comments, `PLAN.md`); no second spelling of the name remains in the repository that would have to be explained or maintained. A future rename is the same sweeping replacement as long as there is no published version.

## ADR-23. The prebuilt wasm is in the npm tarball; CI builds it, not the user

**Context.** The package user has no .NET SDK and no `wasm-tools` workload; building the runtime takes minutes and requires a patched LEAN clone (`lean/upstream`, which is not in the repository — `.gitignore`).

**Decision.** `runtime/` (dotnet.js, dotnet.native.wasm, the LEAN assemblies) is included in the package's `files` and goes into the tarball from the machine where it was built; `scripts/check-dist.mjs` (`prepack`) refuses to pack without it. `.github/workflows/ci.yml`: the `build` job installs .NET per `global.json`, caches `lean/upstream` keyed by `lean/patches/UPSTREAM` and the patches, runs `npm run build:runtime`, `npm pack`, publishes the `runtime` and `npm-tarball` artifacts; the `test` job (matrix cli, live, bridge, regression-smoke, dist, examples) downloads the runtime artifact instead of rebuilding; the `publish` job, on a `v*` tag, does `npm publish --provenance` from the same tarball. `.npmignore` guards `files` against accidental exclusions (`docs/`, `scripts/`, `tests/`, `examples/`, `lean/`, `runtime/docs/`).

**Alternatives.** Building wasm in `postinstall` — rejected (the user has no SDK); downloading the runtime from GitHub Releases in `postinstall` — rejected (offline installation, trust, an extra point of failure); keeping `runtime/` in git — rejected (20 MB of binaries per commit).

## ADR-24. `examples/` is executable CLI documentation

**Context.** Examples of backtest/paper/live projects are needed, from which another agent will write the documentation, and which cover all CLI commands and flags.

**Decision.** Each example is a self-contained workspace with `package.json` (`"quantlean": "file:../.."`), a `README.md` in English, `main.ts`, `config.json`, `tsconfig.json`. The README is both the instructions and the test: `tests/examples/examples.test.mjs` copies the example, executes the README's ```bash blocks in order and checks the `<!-- test: expect /regex/ -->` directives; `<!-- test: network -->` only with `QC_EXAMPLES_NETWORK=1`, `<!-- test: skip -->` never (an exchange account or a debugger is needed). A second test parses `quantlean --help` of all commands and requires that every command and every flag appear in at least one README (including the index `examples/README.md`) — this way the examples do not fall behind the CLI. The data adapters (Yahoo Finance, Binance Vision) and the REST brokerage template live in the examples, not in the package: they are samples to copy into `modules/`, not supported integrations.

**Consequences.** A new CLI flag without an example breaks `tests/examples`; the examples also run in CI (the `examples` matrix entry, without network blocks).

## ADR-25. The backtest runs in steps so that proxy handles get released

**Context.** The lifetime of managed objects visible from JS is determined by the V8 garbage collector: `Map<handle, WeakRef<proxy>>` plus `gc()` and the release of empty `WeakRef`s (06-bridge). The backtest ran as one synchronous `RunBacktest()` call. By the ECMAScript specification, the target of a `WeakRef` created or dereferenced in the current job stays alive until the end of the job (KeepDuringJob, `ClearKeptObjects`); verified on Node 22: within one job after `gc()` 0 of 1000 `WeakRef`s are empty, in the next one 1000 of 1000. So during the whole backtest not a single handle was released, and the sweep every 20,000 proxies only wasted time on `gc()`. For minute algorithms this fit into memory; `RegressionAlgorithm` with tick SPY (2.7 million slices) ran out of memory — the only entry in `known-failures.json`.

**Options.** (1) Deterministic release at the end of every callback — breaks any strategy that stores a proxy in a field (`this.spy = addEquity(...).symbol`), with no way to tell a stored proxy from a temporary one. (2) Reference counting — impossible in JS. (3) Give V8 a job boundary: run the engine in portions. (3) was chosen: the infrastructure already exists — the `AlgorithmManager.RunAsync` patch with `WaitForDataAsync` and the `LiveRuntime` gate (ADR-12).

**Decision.** `NodeBacktestSynchronizer : Synchronizer` returns a `null` slice every `backtest-step-slices` slices (2000 by default), the loop parks; `BacktestRuntime` (`Start`/`Step`/`State`, a mirror of `LiveRuntime`) releases the gate on every step; the exports `BacktestStart`/`BacktestStep`/`BacktestState`; the former `RunBacktest` is the same step loop driven to the end in one call (for scripts without a JS algorithm). Between steps the host does `setImmediate` and `bridge.collect()` (a sweep at ≥ 5000 new proxies since the last time); the sweep inside the job is removed. `LiveDriver.step` also calls `collect()` — live sessions used to leak for the same reason. The data stream does not change: the `null` slice does not reach the algorithm, the step boundary is not tied to days.

**Consequences.** Backtest memory is bounded by live proxies rather than by the number of slices; `RegressionAlgorithm` is removed from `known-failures.json`; `tests/bridge` checks that handles are released between steps and that retained proxies remain valid. The price is a switch into the event loop every 2000 slices (microseconds) and a `gc()` for every 5000 proxies.
