# Review ledger

One row per source file of the bridge, the LEAN patch and the Node side (`node scripts/review-ledger.mjs` lists the scope and the files without a row; the check fails while any is missing). A row says what must hold in the file and which command showed it. **Status** is one of: *probed* (an executable probe in this repository showed the invariants; the command is in the row), *read* (a reviewer read the file and recorded no probe: the row is a claim, not evidence), *not reviewed under this protocol*. Earlier reviews (REVIEW.md, reviews 1–4) read most of these files; a reading that left no probe is listed as *read* at best, and as *not reviewed* where the reviewer could not say afterwards what was checked.

A review is accepted when every row is *probed* or carries a written reason why no probe exists, the full regression corpus has run (`QC_REGRESSION=all` for C#, the TypeScript ports and the C#/TypeScript equivalence) with its output attached, and every divergence is fixed in the bridge or recorded with a reproduction.

| file | lines | invariants | probe | status |
|---|---|---|---|---|
| `bin/quantlean.mjs` | 5 | | | not reviewed under this protocol |
| `lean/Lean.Node/Api/JsBases.cs` | 146 | | | not reviewed under this protocol |
| `lean/Lean.Node/AssemblyInfo.cs` | 4 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/AotWrapperSeeds.cs` | 64 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/ApiManifest.cs` | 370 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/Exports.cs` | 192 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/GenericInference.cs` | 157 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/Host.cs` | 102 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/Interop.cs` | 574 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/JsFunction.cs` | 143 | a selector answering with tickers yields US equities for the unknown ones (LEAN's string selector overloads), Symbols and universe rows pass through, a mixed list too | `npx vitest run tests/strategies/strategies.test.mjs -t "universe ids|universe data"` | probed, round 115 |
| `lean/Lean.Node/Bridge/JsSubclass.cs` | 648 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/Marshal.cs` | 774 | a bare number never converts to `TimeSpan`; a number that names no member of a non-Flags enum does not bind; a string is a `Symbol` as a subscribed ticker, a US equity the map files know, or an identifier in string form; any other ticker is LEAN's unknown symbol (the implicit conversion's placeholder) with one error line per ticker (ADR-32); `(decimal)double` keeps 15 significant digits; NaN/∞ bind to nothing numeric | `npx vitest run tests/bridge/overloads.test.mjs tests/bridge/errors.test.mjs` (`IndicatorHistory(…, 10.5)` → no overload; `QC_UPDATE_BINDINGS=1` regenerates); `npx vitest run tests/bridge/bridge.test.mjs -t edges` (`history('BTCUSD', 3)` = 0 with the log line naming the ticker, `marketOrder('BTCUSD', 1)` Invalid, `history('spy', 3)` = 3, SID form = 3); `QC_REGRESSION=StringToSymbolImplicitConversionRegressionAlgorithm,ManuallySetMarketHoursAndSymbolPropertiesDatabaseEntriesAlgorithm npx vitest run tests/regression/typescript.test.mjs` (LEAN's own string conversion test) | probed, round 115 |
| `lean/Lean.Node/Bridge/MemberResolver.cs` | 998 | overload scores int 7 < decimal 8 < double 9; `Describe` names the failing argument (TimeSpan, enum member) only at a position no count-compatible overload takes the number at; the identifier string form reaches the Symbol indexer; `get(key)` by an unknown ticker is the default (LEAN's KeyNotFoundException on the placeholder) | `npx vitest run tests/bridge/bridge.test.mjs -t edges`; `npx vitest run tests/strategies/strategies.test.mjs -t "symbols workbench|python indexing|slice api|symbol change|order edges"` | probed, round 115 |
| `lean/Lean.Node/Bridge/ObjectRegistry.cs` | 87 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/Runtime.cs` | 97 | | | not reviewed under this protocol |
| `lean/Lean.Node/Bridge/TypeRegistry.cs` | 85 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/JsBrokerage.cs` | 1025 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/LiveClock.cs` | 54 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/LiveRuntime.cs` | 295 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/LiveSnapshots.cs` | 400 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/MixedInputBarConsolidator.cs` | 148 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeAggregationManager.cs` | 49 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeBrokerageMessageHandler.cs` | 125 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeBrokerageTransactionHandler.cs` | 38 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeCommandHandler.cs` | 117 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeDataQueueHandler.cs` | 184 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeEngine.cs` | 39 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveDataFeed.cs` | 75 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveRealTimeHandler.cs` | 59 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveResultHandler.cs` | 38 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveSetupHandler.cs` | 65 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveSynchronizer.cs` | 164 | | | not reviewed under this protocol |
| `lean/Lean.Node/Live/NodeLiveTransactionHandler.cs` | 14 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/BacktestRuntime.cs` | 177 | the gate parks on a null slice and resumes on the host's next step without losing a slice; `Finish` runs once; a step that never returns is ended by the host's watchdog (ADR-30) | `npx vitest run tests/bridge/bridge.test.mjs -t "parking the engine"`; `npx vitest run tests/live/hangs-engine.test.mjs` | probed, round 115 (parking); the watchdog by the live suite |
| `lean/Lean.Node/Providers/NodeApi.cs` | 113 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeBacktestSynchronizer.cs` | 71 | a null slice parks the algorithm manager and changes nothing else: parking after every slice, after every seventh and at the default 2000 gives the same statistics, orders, profit/loss and log lines (scheduled events at a fixed time and on an interval, a consolidator, an indicator warming up, end-of-day, daily orders); a step also ends at a new day and past `backtest-step-handles` | `npx vitest run tests/bridge/bridge.test.mjs -t "parking the engine"` (`StepInvarianceAlgorithm`, three intervals, one result); `QC_REGRESSION=all npx vitest run tests/regression/csharp.test.mjs` (LEAN's expected statistics at the default interval) | probed, round 115 |
| `lean/Lean.Node/Providers/NodeBacktestingResultHandler.cs` | 91 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeHttpHandler.cs` | 92 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeJobQueue.cs` | 21 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeLeanManager.cs` | 57 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeLogHandler.cs` | 18 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeMessagingHandler.cs` | 148 | | | not reviewed under this protocol |
| `lean/Lean.Node/Providers/NodeSetupHandler.cs` | 64 | | | not reviewed under this protocol |
| `lean/Lean.Node/Testing/NullDataMonitor.cs` | 17 | | | not reviewed under this protocol |
| `lean/Lean.Node/Testing/RegressionCatalog.cs` | 63 | | | not reviewed under this protocol |
| `lean/Lean.Node/Testing/RegressionResultHandler.cs` | 26 | | | not reviewed under this protocol |
| `lean/Lean.Node/Testing/TestFundamentalDataProvider.cs` | 147 | | | not reviewed under this protocol |
| `lean/Lean.Node/Tooling/DataTools.cs` | 186 | `SymbolInfo` returns the exchange and data zones and the sessions of every weekday with their state; the map/factor providers are initialized outside `Engine.Run` | `npx vitest run tests/cli/import.test.mjs tests/cli/data.test.mjs` | probed, round 115 |
| `lean/Lean.Node/Wrappers/AlgorithmJsWrapper.cs` | 1222 | | | not reviewed under this protocol |
| `lean/Lean.Node/main.mjs` | 1 | | | not reviewed under this protocol |
| `lean/patches/UPSTREAM` | 2 | | | not reviewed under this protocol |
| `lean/patches/lean-browser.patch` | 2048 | the patched engine reproduces LEAN's statistics for every regression algorithm, and the TypeScript port reproduces the C# run event by event; single-threaded replacements (`SynchronousProducerEnumerator`, the wasm synchronizers, `DailyPreciseEndTime`) change no result | `QC_REGRESSION=all npx vitest run tests/regression/csharp.test.mjs`; `npx vitest run tests/regression/equivalence.test.mjs`; `QC_REGRESSION=all npx vitest run tests/regression/typescript.test.mjs`; `tests/fuzz` against native LEAN; `npm run test:nunit`. Results (round 115, final build): equivalence 374 passed + the 7 fixed rerun green, C# all 802/802, TypeScript all 381 passed / 1 skipped, fuzz 16/16, NUnit in wasm as expected; REVIEW.md, «Полный прогон» | probed by the full corpus, round 115 |
| `lib/bridge/globals.mjs` | 127 | | | not reviewed under this protocol |
| `lib/bridge/index.mjs` | 987 | a constructed Symbol equal to a live one is the live proxy (one handle, one proxy); a bracket read keyed by a managed object hands the indexer the object (`Symbol.toPrimitive` side channel, hint `string` only); for the `number` and `default` hints coercion is what it was (the numeric value where there is one, else the string form: ported algorithms compare `TimeSpan`s by their string forms, and the first version of the method broke five of them, caught by the equivalence corpus); `collect()`/`sweep()` keep handles of reachable proxies | `npx vitest run tests/bridge/bridge.test.mjs -t edges` (`bars[xyz]` outside the cache = 1.5, two markets of one ticker = 100/200); `npx vitest run tests/strategies/strategies.test.mjs -t "symbols workbench|proxy protocol"`; `QC_REGRESSION=FuturesExtendedMarketHoursRegressionAlgorithm,SecuritySessionRegressionAlgorithm,SecuritySessionWithChangeOfResolutionRegressionAlgorithm,TickDataFilteringAlgorithm,RegressionAlgorithm npx vitest run tests/regression/typescript.test.mjs` (the coercion order) | probed, round 115 |
| `lib/cli/args.mjs` | 230 | | | not reviewed under this protocol |
| `lib/cli/brokerage-modules.mjs` | 153 | | | not reviewed under this protocol |
| `lib/cli/commands/backtest.mjs` | 142 | | | not reviewed under this protocol |
| `lib/cli/commands/build.mjs` | 103 | | | not reviewed under this protocol |
| `lib/cli/commands/config.mjs` | 90 | | | not reviewed under this protocol |
| `lib/cli/commands/data.mjs` | 290 | the machine's zone is read before the engine moves to UTC and handed to the import job; the zone warnings reach stderr | `npx vitest run tests/cli/import.test.mjs -t "round 115"` | probed, round 115 |
| `lib/cli/commands/init.mjs` | 106 | | | not reviewed under this protocol |
| `lib/cli/commands/library.mjs` | 190 | | | not reviewed under this protocol |
| `lib/cli/commands/live.mjs` | 510 | | | not reviewed under this protocol |
| `lib/cli/commands/logs.mjs` | 102 | | | not reviewed under this protocol |
| `lib/cli/commands/object-store.mjs` | 195 | | | not reviewed under this protocol |
| `lib/cli/commands/optimize.mjs` | 265 | | | not reviewed under this protocol |
| `lib/cli/commands/project.mjs` | 92 | | | not reviewed under this protocol |
| `lib/cli/commands/report.mjs` | 166 | | | not reviewed under this protocol |
| `lib/cli/commands/research.mjs` | 158 | the engine boots on UTC here too (ADR-31) | none under a foreign zone: `tests/cli/tools.test.mjs` covers the command, not the zone; reasoning: `useEngineClock()` runs before `bootRuntime`, in the main thread | read, round 115; zone untested |
| `lib/cli/engine-config.mjs` | 146 | | | not reviewed under this protocol |
| `lib/cli/main.mjs` | 58 | | | not reviewed under this protocol |
| `lib/cli/templates/main.ts` | 24 | | | not reviewed under this protocol |
| `lib/cli/templates/research.ts` | 12 | | | not reviewed under this protocol |
| `lib/cli/verbose.mjs` | 13 | | | not reviewed under this protocol |
| `lib/cli/workspace.mjs` | 156 | | | not reviewed under this protocol |
| `lib/data/download.mjs` | 189 | | | not reviewed under this protocol |
| `lib/data/generate.mjs` | 81 | | | not reviewed under this protocol |
| `lib/data/import.mjs` | 1168 | a wall clock of another zone than `--timezone` is named, by the share of the volume in the regular session (60%/75%/90% rules); instants, always open markets, hour and daily files are not judged; the multi-symbol branch carries the wall clock counts | `npx vitest run tests/cli/import.test.mjs` (the SPY minute file rewritten in Moscow time: `pass --timezone Europe/Moscow`; with the flag byte-equal to the zip) | probed, round 115 |
| `lib/data/xlsx.mjs` | 285 | | | not reviewed under this protocol |
| `lib/engine/algorithm-loader.mjs` | 67 | | | not reviewed under this protocol |
| `lib/engine/backtest.mjs` | 252 | the worker is created after the zone switch; the zone line is verbose-only so the artifacts do not depend on the machine; the watchdog ends a silent job (ADR-30) | `npx vitest run tests/cli/environment.test.mjs` (identical artifacts under five zones); `tests/live/hangs*.test.mjs` | probed, round 115 (zone); watchdog by the live suite |
| `lib/engine/boot.mjs` | 68 | | | not reviewed under this protocol |
| `lib/engine/clock.mjs` | 34 | the engine host runs on UTC whatever the machine's zone; re-applied per job; a worker inherits the zone | `npx vitest run tests/cli/environment.test.mjs -t "local-time getters"` (Moscow, Chatham, Los Angeles: `local 1/9:31 utc 1/9:31`); `tests/strategies -t "dates workbench"` | probed, round 115 |
| `lib/engine/config.mjs` | 96 | | | not reviewed under this protocol |
| `lib/engine/download.mjs` | 37 | | | not reviewed under this protocol |
| `lib/engine/host-paths.mjs` | 146 | | | not reviewed under this protocol |
| `lib/engine/job.mjs` | 281 | | | not reviewed under this protocol |
| `lib/engine/process-host.mjs` | 12 | | | not reviewed under this protocol |
| `lib/engine/runtime-path.mjs` | 38 | | | not reviewed under this protocol |
| `lib/engine/sync-http.mjs` | 154 | | | not reviewed under this protocol |
| `lib/engine/worker.mjs` | 9 | | | not reviewed under this protocol |
| `lib/live/broker-adapter.mjs` | 217 | | | not reviewed under this protocol |
| `lib/live/brokerage.mjs` | 266 | | | not reviewed under this protocol |
| `lib/live/data-provider.mjs` | 137 | | | not reviewed under this protocol |
| `lib/live/driver.mjs` | 464 | | | not reviewed under this protocol |
| `lib/live/exports.mjs` | 9 | | | not reviewed under this protocol |
| `lib/live/history.mjs` | 31 | | | not reviewed under this protocol |
| `lib/live/index.mjs` | 5 | | | not reviewed under this protocol |
| `lib/live/sync-bridge.mjs` | 103 | | | not reviewed under this protocol |
| `lib/live/transport-worker.mjs` | 475 | | | not reviewed under this protocol |
| `lib/live/transport.mjs` | 109 | | | not reviewed under this protocol |
| `lib/live/zip.mjs` | 102 | | | not reviewed under this protocol |
| `lib/loader/client-loader.mjs` | 240 | | | not reviewed under this protocol |
| `lib/loader/override-module.mjs` | 69 | | | not reviewed under this protocol |
| `lib/loader/project-env.mjs` | 67 | | | not reviewed under this protocol |
| `lib/loader/resolve.mjs` | 54 | | | not reviewed under this protocol |
| `lib/loader/transpile.mjs` | 52 | | | not reviewed under this protocol |
| `lib/optimizer/config.mjs` | 56 | | | not reviewed under this protocol |
| `lib/optimizer/index.mjs` | 6 | | | not reviewed under this protocol |
| `lib/optimizer/objectives.mjs` | 156 | | | not reviewed under this protocol |
| `lib/optimizer/optimizer.mjs` | 209 | | | not reviewed under this protocol |
| `lib/optimizer/parameters.mjs` | 131 | | | not reviewed under this protocol |
| `lib/optimizer/strategies.mjs` | 239 | | | not reviewed under this protocol |
| `lib/report/assets/report.css` | 540 | | | not reviewed under this protocol |
| `lib/report/assets/template.html` | 359 | | | not reviewed under this protocol |
| `lib/report/charts.mjs` | 200 | | | not reviewed under this protocol |
| `lib/report/report.mjs` | 404 | | | not reviewed under this protocol |
