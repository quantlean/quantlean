# Test-driven development

## Principle

The reference for correctness is LEAN itself. The LEAN repository has a ready-made regression corpus, and the port must pass it:

1. **`Algorithm.CSharp/*.cs`** — 788 regression algorithms (at commit `b07eecfc`; PLAN.md says 727 — that figure is outdated). Each implements `IRegressionAlgorithmDefinition` (`Common/Interfaces/IRegressionAlgorithmDefinition.cs`):
   `ExpectedStatistics` (a dictionary of "Total Orders", "Sharpe Ratio", "End Equity", …), `Languages`, `DataPoints`, `AlgorithmHistoryDataPoints`, `AlgorithmStatus`, `CanRunLocally`, `CustomConfigurations`. Example: `Algorithm.CSharp/BasicTemplateAlgorithm.cs:93`.
2. **`Algorithm.Python/*.py`** — the Python versions. They carry no expected statistics: 344 C# algorithms list `Language.Python` in `Languages`, and the `.py` of the same name must produce the same `ExpectedStatistics` as the C# file. The pair "`X.cs` + `X.py`" is a ready-made reference for a port to TypeScript: the numbers come from C#, the code is carried over from Python (porting rules — PLAN.md §8).
3. **The harness in `Tests/`:** `Tests/RegressionTests.cs` collects all algorithms by language (`GetRegressionTestParameters`) and for each calls `AlgorithmRunner.RunLocalBacktest(...)` (`Tests/AlgorithmRunner.cs`), which compares the actual statistics with the expected ones line by line (string comparison, `AssertAlgorithmState`), and the test additionally checks `DataPoints` and `AlgorithmHistoryDataPoints` (unless `-1`). The data is the repository's `Data/` folder.

This harness has been carried over to vitest one to one. Any change in the engine/bridge/CLI is verified by a run of the corpus; a strategy port to TS is considered done when its statistics match the C# reference.

## What was carried over

| LEAN (`Tests/`) | quantlean |
|---|---|
| `GetRegressionTestParameters` (reflection over `Algorithm.CSharp`) | `[JSExport] RegressionCatalog()` (`Lean.Node/Testing/RegressionCatalog.cs`) → `scripts/gen-regression-catalog.mjs` → **`tests/regression/catalog.json`** (788 entries; generated from the assemblies, handles inheritance of definitions). Before instantiation the map/factor providers are initialized, as in `TestGlobals.Initialize()`: algorithm constructors create `Symbol`s. |
| `AlgorithmRunner.RunLocalBacktest` | `tests/regression/helpers.mjs: runRegressionCase()` — config as in the runner: `setup-handler` → `NodeSetupHandler`, `result-handler` → `Testing.RegressionResultHandler` (`RunResultsAnalysis=false`, records the runtime error), `data-monitor` → `NullDataMonitor`, `fundamental-data-provider` → `TestFundamentalDataProvider`, plus the algorithm's `CustomConfigurations`. Launch — `lib/engine/backtest.mjs` in a separate `worker_thread`, one wasm per run. |
| `AssertAlgorithmState` | `compareRun()` — status, `hasRuntimeError` when `Completed` is expected, each `ExpectedStatistics` key as a string (normalizing `-0`→`0`), `DataPoints`, `AlgorithmHistoryDataPoints`. `OrderListHash` is not checked: the C# harness computes it from its own order log. |
| `RegressionTests.AlgorithmStatisticsRegression` for `Language.CSharp` | **`tests/regression/csharp.test.mjs`** — proves the correctness of the engine port itself (algorithm in C#, engine in wasm) |
| the same for `Language.Python` | **`tests/regression/typescript.test.mjs`** (Phase 3+) — for each pair `X.cs + X.py`, `tests/parity/X/main.ts` is run, expectations from C# |

## How to run

```bash
npm run catalog                                   # rebuild tests/regression/catalog.json (after changing the upstream commit)
npm test                                          # QC_REGRESSION=smoke — 20 representative algorithms
QC_REGRESSION=all npm test                        # the whole corpus (768 locally runnable)
QC_REGRESSION=python npm test                     # only algorithms with a Python twin (344)
QC_REGRESSION=BasicTemplateAlgorithm,HistoryAlgorithm npm test
QC_REGRESSION='/Option.*Regression/' npm test
QC_JOBS=4 ...                                     # parallel engine workers (default min(cpu, 8))
MONO_LOG_LEVEL=debug MONO_LOG_MASK=aot ...        # Mono runtime logging passed through to the wasm runtime (engine diagnostics, ADR-26)
QC_INCLUDE_KNOWN=1 ...                            # also run algorithms from known-failures.json
```

Artifacts of each run: `tests/.runs/<lang>/<Name>/` — `engine.log` (engine log), `packets.json` (packets, except the result), `verdict.json` (verdict and divergences), `config` (the config passed to the engine) and the LEAN result files (`<Name>.json`, `-order-events.json`, `-log.txt`).

`QC_SHARD=i/n` (both regression suites) — the i-th of n deterministic parts of the selection (sorted by name, round-robin): this is how CI runs the whole corpus in parallel jobs without trimming it ([12-distribution.md](12-distribution.md)).

## TypeScript ports (`tests/regression/typescript.test.mjs`)

The counterpart of the `Language.Python` branch in `RegressionTests.cs`: for each folder `tests/parity/<Name>/main.ts`, the catalog entry `<Name>` and its `ExpectedStatistics` from C# are taken; the algorithm is executed through the bridge (`lib/engine/algorithm-loader.mjs`), the comparison is the same `compareRun`. A port is a translation of `Algorithm.Python/<Name>.py` by the table in PLAN.md §8 and the addenda in 06-bridge.md. Run: `node_modules/.bin/vitest run tests/regression/typescript.test.mjs` (`QC_REGRESSION=Name1,Name2`, `QC_BRIDGE_TRACE=1` for overload diagnostics). Artifacts — `tests/.runs/typescript/<Name>/`.

Ports with JS subclasses (06-bridge.md): `AddAlphaModelAlgorithm` (`extends AlphaModel`), `CustomDataRegressionAlgorithm` (`extends JsData`, remote CSV), `CustomWarmUpPeriodIndicatorAlgorithm` (`extends JsIndicator`, including `warmUpIndicator` and 360 history points) — the statistics match C# on all keys.

How ports come to be (a draft by the translator → `tsc` → run → fix) and how the corpus differs from hand-written ports — [08-parity-corpus.md](08-parity-corpus.md). The root `tsconfig.json` includes `tests/parity/**`, so `node_modules/.bin/tsc -p tsconfig.json` is the first filter for the whole corpus (0 errors is mandatory before a run).

`tests/bridge/bridge.test.mjs` — bridge behavior that statistics cannot verify (an exception from JS → `RuntimeError` with the error text), on fixtures from `tests/bridge/fixtures/`. `HandleLifetimeAlgorithm` (5 days of SPY minute, `backtest-step-slices: 250`) checks handle lifetime ([ADR-25](02-architecture-decisions.md)): after the backtest, live handles are fewer than a quarter of the proxies created (without releasing between steps there would be as many as proxies), and a bar of the first slice retained by the strategy is valid in `onEndOfAlgorithm`; the backtest result with a JS algorithm contains `steps`, `slices`, `createdProxies`, `liveHandles`.

`tests/bridge/http.test.mjs` — HTTP from wasm: the synchronous helper (`requestSync`: GET/POST, error statuses as responses, network errors and timeouts as exceptions, worker survival), `downloadSync` (basic auth, empty body + a log line on error), `HttpClient.SendAsync(...).Result` through `NodeHttpHandler` (the `TestHttp` export), `TestDownload`, managed SHA3-256 against `node:crypto`, and `this.download(...)` from a strategy in the engine worker. The echo server lives in a separate thread (`tests/bridge/helpers/echo-server.mjs`): the thread waiting for the response is blocked by `Atomics.wait`. The fixture `CustomConsolidatorAlgorithm.ts` (a port of `CustomConsolidatorRegressionAlgorithm.py`, which has no C# reference) checks three ways to assemble a consolidator: the number of bars of each (6 daily at 15:10, 3 two-day, 41 hourly, 1 five-day), an SMA on a custom consolidator, the `JsConsolidator` window, orders.

## C# / TypeScript equivalence (`tests/regression/equivalence.test.mjs`)

The statistics compare a run to a dozen aggregate numbers; differences that cancel out, or that only touch orders, charts or control flow, pass them. This suite runs the C# algorithm and its TypeScript port in the wasm engine on the same data and compares the artifacts of the two runs (`tests/regression/equivalence.mjs`, both written by `RegressionResultHandler` into `tests/.runs/equivalence/<Name>/{csharp,typescript}`):

- **asserted**: `statistics`, `runtimeStatistics`, `profitLoss`, `totalPerformance` (closed trades without their random GUIDs), the whole order-event sequence, the orders (without the tag), the engine charts point by point (Strategy Equity, Benchmark, Drawdown, Exposure, Portfolio Turnover, Capacity, Assets Sales Volume, Portfolio Margin), the data and history counters and the final status;
- **reported** (`equivalence.json` and `log.diff` in the run folder): order tags, the algorithm's own charts (series and point counts), the number of log lines per timestamp and the log texts (numbers to 6 significant digits). The Python twins the ports come from log differently from the C# originals, so the log is where a changed control flow shows up, not a failure.

Lines whose presence or time depends on the wall clock are skipped (`Launching analysis`, `completed in N seconds`, `Processing algorithm warm-up request N%`). `tests/regression/equivalence-waivers.json` (`{ Name: { check: reason } }`) waives a check for an algorithm that legitimately differs; the waiver is written to the report. Selection, sharding and known failures as in the TypeScript suite; CI runs it as 6 shards.

## Differential fuzz on generated data (`tests/fuzz/`)

The regression corpus runs fixed algorithms on fixed data. The fuzz suite varies the data and the engine configuration instead and compares three engines on each case: the unpatched native LEAN (the reference), the wasm engine running the C# probe, and the wasm engine running the probe's TypeScript port.

- **The probe** `tests/fuzz/FuzzProbeAlgorithm.cs` (compiled into `Lean.Node` as an internal class, so it stays out of the API manifest) and its port `FuzzProbeAlgorithm.ts` read their window, resolution, market, security type and tickers from parameters (`fuzz-start`, `fuzz-end`, `fuzz-resolution`, `fuzz-security-type`, `fuzz-market`, `fuzz-tickers`). Per symbol: two SMAs, a consolidator (weekly for daily data, hourly for minute data, daily for hour data; trade bars for equities, quote bars elsewhere), a 20-bar warm-up, a scheduled event 30 minutes after the open (a wall-clock time for crypto, whose market never closes), a history request, and an SMA-cross trade. It counts what it sees — bars, warm-up bars, consolidated bars, splits, dividends, symbol changes, delistings, scheduled events and the UTC hours they fired at, history bars, orders — into runtime statistics `fuzz-*`.
- **The cases** `tests/fuzz/cases.json` come from `node scripts/fuzz-synthetic.mjs --cases N --seed S`: a pure function of the seed (mulberry32). Each case picks a security type (two equity cases to one forex and one crypto), a resolution, a window around a clock event (the two US daylight saving changes, a year end, the 2016 leap day, a plain stretch), one to three tickers, a data density, and for equities a share of symbols with splits and dividends. Two fixed two-year daily equity cases with every symbol split and paying are appended, because the random windows are weeks long and the generator spreads a symbol's corporate actions over its whole life.
- **The data** `tests/fuzz/data` (`--generate`) comes from LEAN's `RandomDataGenerator` through `scripts/lib/synthetic-data.mjs` (shared with `native-reference.mjs --synthetic`), one generator job per case plus hour data for the first ticker where the case is not at hour resolution: LEAN subscribes the benchmark at hour resolution whatever the algorithm's resolution is. The folder is committed, like `tests/regression/synthetic-data`, so the suite needs no .NET.
- **The references** `tests/fuzz/references.json` (`--reference`) are native runs of the probe in `.cache/lean-clean` (the probe is copied into `Algorithm.CSharp/Fuzz/` for the build and removed again): statistics, runtime statistics and the order count, each case run twice. A case is rejected, with the reason recorded, when the native run fails, differs between its two runs, asks for data the generator did not write, sees no bars, or when the engine stops the algorithm because the portfolio value fell to zero on the generated prices.
- **The test** `tests/fuzz/fuzz.test.mjs` runs each accepted case as C# and as TypeScript (`runRegressionCase` with `parameters` and `tsEntry`), asserts both reproduce the native `statistics` and every `fuzz-*` counter exactly, and compares C# to TypeScript with `compareRuns` from the equivalence suite (orders, order events, charts, logs, closed trades). `QC_FUZZ=id1,id2` selects cases; the runs land in `tests/.runs/fuzz/<id>/{csharp,typescript}` with `equivalence.json`. CI runs it as the `fuzz` suite.

Results and findings are in [08-parity-corpus.md](08-parity-corpus.md#differential-fuzz-native-vs-wasm-vs-typescript-on-generated-data).

## Error paths and resources (`tests/bridge/errors.test.mjs`)

Fixtures in `tests/bridge/fixtures/`: `ErrorSitesAlgorithm.ts` throws from the handler named by the `error-site` parameter (ten sites, plus `error-kind` string/object and a `caught-managed` mode where the strategy catches a managed `KeyNotFoundException` and completes), `AsyncHandlerAlgorithm.ts` (an `async onData`, resolving or rejecting: refused at the first call), `RetainedHandlesAlgorithm.ts` (every bar kept vs a window of 50: the live handle count follows the retained set), `LongDailyAlgorithm.ts` (1998-2014 daily, five equities, indicators, a weekly consolidator, monthly rebalancing: completes in under a minute on the AOT runtime with a bounded handle count). Part of the `bridge` CI job.

## Overload matrix (`tests/bridge/overloads.test.mjs`)

Every group of LEAN overloads a JS call cannot tell apart by argument kinds, from the API manifest, bound in strict mode with sample arguments inside a running algorithm and compared with the committed record `tests/bridge/overload-bindings.json` ([06-bridge.md](06-bridge.md#overload-matrix-scriptsoverload-matrixmjs-testsbridgeoverloadstestmjs)). Part of the `bridge` CI suite; `QC_UPDATE_BINDINGS=1` rewrites the record after a deliberate change of the scoring rules.

## LEAN's NUnit suites in wasm (`npm run test:nunit`, `tests/nunit/`)

The upstream unit tests of the code the engine is built from, run inside the wasm runtime: `lean/Lean.Node.Tests` is a browser-wasm project (interpreter, no AOT; assembly name `QuantConnect.Tests`, so `InternalsVisibleTo` of the LEAN assemblies applies) that compiles LEAN's `Tests/Indicators/*`, `Tests/Common/Data/**`, `Tests/Common/Securities/**`, `Tests/Common/Orders/**` and the helpers they need (`Tests/Symbols.cs`, `TestGlobals.cs`, the `Engine/DataFeeds` stubs, the brokerage parameter classes) with NUnit 4 + NUnitLite. What the wasm runtime cannot give is replaced in the project: `Console.In` (the NUnitLite `TextRunner` reads it; `Entry.cs` runs `NUnitTestAssemblyRunner` itself), `Assembly.Location` (empty in wasm; the assembly is built by name through `DefaultTestAssemblyBuilder`), threads (`RunOnMainThread`, `NumberOfTestWorkers=0`), NUnit 3 classic asserts (`<Using Alias>` to `NUnit.Framework.Legacy`), `AlgorithmRunner.RunLocalBacktest` (regression runs belong to `tests/regression`: the stub throws `IgnoreException`), `BrokerageTests` (abstract base only, the brokerage suites themselves are not compiled). Python tests are excluded by name (`Python*.cs`, `test !~ /Python/`); what remains of pythonnet fails in `TypeInitializationException` and is a known failure.

- `scripts/run-nunit.mjs [--publish] [--where <filter>] [--result <xml>] [--explore <xml>] [--progress <file>] [--labels]` — publishes the test app when asked (`dotnet publish`, ~2 min the first time, seconds after), boots it on `tests/nunit/config.json` (data folder `lean/upstream/Data/`, cwd `lean/upstream/Tests` as NUnit expects) and runs the filter. `--progress` gets every test's name as it starts and its outcome when it ends, written synchronously from C#: the runtime has no threads, so a test that waits on one (`Monitor.Wait`, `Thread.Join`, `Task.Wait` on a thread pool task) never returns, and the last line names it.
- `scripts/nunit-suite.mjs [--jobs N] [--watchdog S] [--only <regex>] [--out <json>]` — explores the test tree (`--explore`), then runs one fixture per process, N at a time (default: the cores, at most 4); a process whose progress file does not grow for S seconds (default 300) is killed, the test that was running is recorded as hung, and the fixture runs again without that method until it completes. The outcomes of every fixture (NUnit3 XML in `tests/.runs/nunit/fixtures/`) are merged into `tests/.runs/nunit/results.json`.
- `tests/nunit/nunit.test.mjs` runs the suite and compares it with `tests/nunit/expectations.json`: `knownFailures` (full test name → reason; an unexpected failure fails, a listed one that passes fails too, so the list only shrinks by hand), `knownHangs` (fixture.method → reason), `flaky` (full test name → reason; the outcome depends on the wall clock, so either way is accepted: `BollingerBandsTests.DoesNotUpdateWhenStale` passes on the CI runner and fails on a faster machine where two consecutive `DateTime.UtcNow` coincide), `minimumTestCount` (a fixture dropped from the project is noticed). `QC_NUNIT_ONLY=<regex over fixture names>` narrows a local run; known entries outside the selection are then ignored.

A quick local check: `node scripts/run-nunit.mjs --publish --where "class == QuantConnect.Tests.Indicators.SimpleMovingAverageTests"` (13 tests, seconds). The whole suite: `npm run test:nunit`, 322 fixtures and 11320 test cases in about twenty minutes on four cores (the interpreter; `MarketHoursDatabaseFormatTests` alone takes eight of them). The expectations hold 75 failing test names (119 cases), every one a platform limit: pythonnet (51), threads started by the upstream transaction handler or waited for by a test (17), `Monitor.Wait` (6), a `Task.Delay` timer that needs the event loop (1), the clock (`Stopwatch` against `Thread.Sleep`, millisecond `DateTime.UtcNow`: 2); two methods hang (`SubscriptionsMemberIsThreadSafe`, `VerifyMarketHoursDataIntegrityForAllSymbols`: worker threads, `Parallel.ForEach`).

## Native references (`scripts/native-reference.mjs`)

For regression algorithms without an `IRegressionAlgorithmDefinition` the expected statistics come from running the C# algorithm in an *unpatched* native LEAN (the .NET 10 SDK, `/opt/dotnet` in the development container):

```bash
node scripts/native-reference.mjs --prepare                 # clean worktree of lean/upstream HEAD in .cache/lean-clean + dotnet build of the Launcher
node scripts/native-reference.mjs --keep-rejected --jobs 2  # every candidate (a .cs + .py pair outside the catalog), 2 runs each
node scripts/native-reference.mjs Name1 Name2               # rerun some; the result merges into the file
node scripts/native-reference.mjs --synthetic               # tests/regression/synthetic-data.json: generate the data (clean ToolBox), run its algorithms
node scripts/native-reference.mjs --synthetic Name1         # rerun one of them on the synthetic folder
```

Options: `--lean DIR` (another LEAN checkout), `--runs N` (default 2), `--jobs N`, `--out FILE`. `--synthetic` reads `tests/regression/synthetic-data.json` (jobs, seed, auxiliary files, algorithms, exclusions), generates each job whose marker in `tests/regression/synthetic-data/.generated/` does not match the spec, and writes entries with `dataFolder` + `synthetic: true`; the harness runs those on that folder ([08-parity-corpus.md](08-parity-corpus.md#synthetic-data-for-the-pairs-rejected-for-missing-data)). The output `tests/regression/native-reference.json` is appended to the catalog by `loadCatalog()` (`reference: 'native'`, test titles `[native reference]`), so `QC_REGRESSION=all`, the shards and `QC_REGRESSION=Name` cover these algorithms like any other; the acceptance rules and the accepted/rejected lists are in [08-parity-corpus.md](08-parity-corpus.md). The per-run kill timeout is 10 minutes (an algorithm that reaches the network can hang).

## A stable runtime for long runs

`dotnet publish` rewrites `AppBundle` in place; workers starting at that moment fail while loading `dotnet.js` (the first full run produced 488 false `Crashed`). For long runs the runtime is copied (`cp -r lean/Lean.Node/bin/Release/net10.0/browser-wasm/AppBundle tests/.runs/runtime-snapshot`) and pointed to via `QUANTLEAN_RUNTIME=…/runtime-snapshot`; the build continues independently.

## Run configuration

The harness mirrors `AlgorithmRunner.RunLocalBacktest`: `RegressionResultHandler` (without `ResultsAnalyzer`), `NullDataMonitor`, `TestFundamentalDataProvider`, `regression-test: true`, `debug-mode: true`, the algorithm's `customConfigurations` on top. Algorithm parameters — `{"ema-fast": 10, "ema-slow": 20}` from `Launcher/config.json` (`ParameterizedAlgorithm` relies on them). Remote custom data (`CustomDataRegressionAlgorithm`, `ConsolidateRegressionAlgorithm` and others) is downloaded from external URLs through the host (ADR-7) and cached in `./cache/data` — the run needs network access on the first launch.

Working directory: the LEAN harness runs from `Tests/bin/<Configuration>`, and several algorithms rely on that (`FillForwardStrictEndTime*RegressionAlgorithm` read `../../TestData/<Name>.zip`, `PersistentCustomDataUniverseRegressionAlgorithm` — `../../../Tests/TestData/daily-stock-picker-backtest.csv`). NODERAWFS resolves relative paths from `process.cwd()`, so `runRegressionCase` does `process.chdir(lean/upstream/Tests/bin/Debug)` (vitest uses the `forks` pool by default, where `chdir` is allowed); all other harness paths are absolute, the download cache is pinned with `cache-location` = `<repo>/cache`.

Algorithm lookup by name: `Composer` sees only public types, while LEAN's `Loader` iterates `Assembly.GetTypes()`, so `NodeSetupHandler`, after `Composer`, also searches among `internal` classes (`WarmupMinuteResolutionRegressionAlgorithm`, `BacktestingBrokerageRegressionAlgorithm`).

Artifacts of each case are in `tests/.runs/<lang>/<Name>/`: `engine.log` (all LEAN log lines), `packets.json`, `verdict.json` (list of divergences), `config`, the backtest result `<Name>.json`.

## Known divergences

`tests/regression/known-failures.json` — `{ "CSharp": { "Name": "reason" }, "TypeScript": {...} }`. Algorithms from the list are marked `skip` by default with the reason in the test name, so that the run stays green and the gaps stay visible. Rule: an entry is added only with a diagnosis (why it diverges, what is needed to fix it) and removed as soon as the test passes.

## Timeouts and hangs

The timeout of one case is 25 minutes (`runRegressionCase`), of a vitest test — 30. On completion the engine worker is always destroyed (`worker.terminate()`): otherwise LEAN timers in single-threaded wasm keep the process alive.

## CLI and loader tests (`npm run test:cli`, `tests/cli/`)

- `args.test.mjs` — the command parser without side effects (ms).
- `client-loader.test.mjs` — ClientLoader on the fixtures `tests/cli/fixtures/workspace` with a stub library instead of wasm: `.env`, `config/*.config.ts`, folder aliases, cycles, TSX, strategy class selection, file name resolution variants (`.js`→`.ts`, barrel index, `.mjs/.cjs`) and the Node `require` hook for `.ts` (ms).
- `cli.test.mjs` — the real engine in a temporary folder (`fs.mkdtemp`), `QUANTLEAN_HOME` points to a temporary folder so as not to touch `~/.quantlean`; the whole Phase 5 acceptance scenario, ~30 s. The file's tests depend on each other in order (init → create-project → backtest → logs), so run the file as a whole, not with `-t`.
- `environment.test.mjs` — the Windows path layer of the engine (`lib/engine/host-paths.mjs`, pure functions and a fake `fs`, checked on every platform) and the CLI in unusual environments (ADR-free, plain checks): a workspace and a project whose paths hold spaces and non-ASCII letters (`quantlean ws (Übung 工作区)`, `Mein Projekt – Stratégie 1`), `--output` into such a folder; the same backtest under `TZ=Pacific/Chatham` (an offset with minutes), `America/New_York`, `Asia/Kolkata`, `Europe/Berlin` with `LC_ALL=de_DE.UTF-8` (decimal comma) and `tr_TR.UTF-8` (the Turkish i) — statistics, orders, order events, the equity curve and the algorithm log must equal the UTC run; the bin shims `linkBin` writes (`.cmd`/`.ps1` on Windows, a relative symlink elsewhere) with a platform parameter so both branches run on any OS. Found by it: the wasm runtime took the host locale from Node's ICU and formatted engine messages with it (`completed in 1,28 seconds ... 3.943 data points`); `Runtime.Initialize` now fixes the invariant culture.
- If the `--debug inspector` test fails with statistics text instead of `Debugger listening` — port 9229 is held by a hung `process-host.mjs` from a previous interrupted run: `pkill -f process-host.mjs`.

## Live loop tests (`npm run test:live`, `tests/live/`)

- `replay.test.mjs`, fixture `tests/live/fixtures/replay-project` (`main.ts` — `ReplayParity`, `modules/replay.data.ts` — a replay provider on a manual clock). Two parts:
  1. Parity through the engine API (`runEngineJob`): a backtest of 2013-10-07…11 and a live replay of the same period in parallel in two workers. The strategy's `Debug` lines are compared: `Fill <id> <utc> <qty> @ <price> fee=<fee>` (11 of them), `Scheduled <time> price=<price>` (5), `End <time> equity= cash= fees= qty=`. Plus `Total Orders` from the status file `<id>.json`, the `OrderEvent`/`LiveResult` packets, `<id>-log.txt`.
  2. The CLI in a temporary workspace (`quantlean init`, a copy of the fixture): `live stop` without a deployment — an error; `live deploy --brokerage "Paper Trading" --data-provider-live replay -d` with `QC_REPLAY_HOLD=1` and `QC_REPLAY_END=2013-10-08` (the clock frozen after the last bar), then `live submit-order`, `live liquidate`, `live command` (AddSecurityCommand) and `live stop` through command files; checked are `result-*.json`, `End 2013-10-08T16:00:00` in the log (`onEndOfAlgorithm` by the manual clock), the disappearance of `pid`, the statistics in `detached.log`; `logs --live`.
- Time: ~50 s on 4 CPUs (replay of 5 days of SPY minute — 4583 bar slots, 4619 steps, ~15 s). Provider variables: `QC_REPLAY_START`, `QC_REPLAY_END` (UTC midnight of the exchange's calendar day), `QC_REPLAY_HOLD`.
- `afterAll` kills the detached engine process if `pid` is left over — otherwise it would hold the workspace.
- `brokerage.test.mjs` (Phase 8), fixture `tests/live/fixtures/sim-project` (`main.ts` — `SimLive` on BTCUSD ticks, `modules/sim.brokerage.ts` — an exchange simulator in the transport worker). API: the `disconnect:3500:1000` scenario in 7 s — Submitted/Filled market order, Submitted/UpdateSubmitted/Canceled limit order, `BrokerageDisconnect`/`BrokerageReconnect`, tick latency (median ≤ step + 50 ms, maximum ≤ 2.5 s), `Total Orders` = 2; `disconnect:1500:never` with a 2 s deadline → runtime error; `connect()` with an error → the deployment does not start. CLI: `--help` with the brokerage flags, `deploy --brokerage "Sim Exchange" -d`, `submit-order` Crypto/coinbase, `cancel-order`, `stop`. ~35 s.
- `chaos.test.mjs` (block 7 of the bug hunt), fixture `tests/live/fixtures/chaos-project` (`main.ts` — `ChaosLive`, `modules/chaos.brokerage.ts` — the simulator that misbehaves on purpose, see [10-brokerage.md](10-brokerage.md#chaos-exchange-testslivechaostestmjs-testslivefixtureschaos-project)): eleven scenarios of 5-6 s each — partial fills, duplicate reports, three kinds of rejection, reports out of order, a fill after the cancel, a fill for an unknown order, a dropped link with a vanished and a foreign order, a failing reconciliation, a flapping link, a crash of the brokerage thread, a silent exchange.
- `bridge-unit.test.mjs` — SyncBridge between two threads (response, error, timeout, skipping an expired response) and the `LeanBrokerage` kill switch (cancel + liquidate) without the engine.

## Phase 9: optimize, data, build

- `tests/optimizer/strategies.test.mjs` — the optimizer port without the engine: grids/order/validation, `Target`/`Constraint`, Grid and Euler (convergence to the optimum in a few rounds), orchestration with a fake runner (pool, backtest failure, early end by `target-value`, log format), round-trip of `optimizer-config.json`.
- `tests/cli/optimize.test.mjs` — `quantlean optimize` on the fixture `tests/cli/fixtures/param-sma` (an SMA trend strategy with `period`/`exit` parameters on SPY sample-data): validation, `--estimate`, a Grid of three backtests two at a time (different Sharpe, optimum = maximum, `logs --optimization`), `--optimizer-config` with Euler and an unsatisfiable constraint.
- `tests/cli/data.test.mjs` — `data generate` (validation before the engine; Daily Equity ×2 with a seed → zip + map/factor + coarse; a backtest reads the generated ticker) and `data download` (the replay provider with `getHistory` from `lean/upstream/Data` → zips in the workspace are byte-for-byte equal to the source; a backtest of the starter project on them; errors).
- `tests/cli/build.test.mjs` — `quantlean build`: `--help`, source/SDK checks; the full build only with `QC_BUILD_TEST=1`.

## Phase 10: distribution

- `tests/dist/pack.test.mjs` (`npm run test:dist`, `QC_DIST_TEST=0` — skip): `npm pack --json` → `npm install -g --prefix <tmp>` → the installed `quantlean` with a `PATH` without dotnet and without the checkout: `--version`, `init`, `create-project`, `backtest`, `tsc --noEmit` of the project against the installed package's types, `live deploy` (Paper Trading + replay) until the first `Filled`, `live stop`. Also checks the tarball contents (`runtime/_framework/dotnet.js` is present; `runtime/docs/`, `lean/`, `scripts/`, `tests/`, `docs/` are absent). Requires access to the npm registry (Babel). ~40 s.
- `scripts/check-dist.mjs` — the prepack check of package readiness (run by `npm pack`/`npm publish`, manually — `npm run check:dist`).

## Examples as tests (`npm run test:examples`, `tests/examples/`)

`examples.test.mjs` ([ADR-24](02-architecture-decisions.md)): for each `examples/<name>` — a copy into a temporary folder (without the generated `backtests/`, `live/`, `data/`, `lean.json`), `"quantlean": "file:../.."` is rewritten to the absolute path of the checkout, `QUANTLEAN_HOME` — a separate folder; then the ```bash blocks of `README.md` are executed in order (`bash -e`), and every block with a `<!-- test: expect /regex/ -->` directive above it must produce a match. `<!-- test: network -->` — the block is executed only with `QC_EXAMPLES_NETWORK=1` (Yahoo, Binance), `<!-- test: skip -->` — never (debugger, a real exchange key). `QC_EXAMPLES=a,b` restricts the set. The second `describe` collects `quantlean --help` of all commands and subcommands and requires that every command and every flag occur in at least one README (including the index), that the index links to every example and that the names start with `backtest-|paper-|live-`. A full run without network takes about 5 minutes (data for crypto/forex/futures/universe is generated by `data generate`).

## Remainder of Phase 5: research, report, object-store, library

- `tests/cli/tools.test.mjs` — object-store (CLI ↔ the strategy's `this.objectStore` through `storage/`), library (`add ms` → the strategy imports the package; a local folder → `file:`; `remove`), report (the report of the last backtest: name/description from the project, all placeholders, ≥12 SVG, KPI, parameters; `--overwrite`; `--pdf` via Playwright, if available), research (`--script` by dates, REPL via stdin with TS, an import error does not crash the REPL). ~40 s.
