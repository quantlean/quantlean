# CLI `quantlean` and the strategy loader (Phase 5)

The commands mirror [lean-cli](https://github.com/QuantConnect/lean-cli) in names, arguments and the form of `--help` (click), but instead of a Docker container with LEAN they run the wasm engine from the package. Strategies are TypeScript without LEAN imports: the API comes from `globalThis`, as in Python after `from AlgorithmImports import *`.

## Layout

```
bin/quantlean.mjs             entry point (#!/usr/bin/env node)
lib/cli/main.mjs            command table → parser and --help
lib/cli/args.mjs            declarative click-style parser (Usage/Options/Commands, usage errors, exit 2; round 110: click's types, INTEGER is a decimal integer, FLOAT a finite number, a boolean from the environment is a BOOL word, a value on a flag is an error)
lib/cli/workspace.mjs       lean.json lookup, JSON-with-comments parsing, project (main.ts + config.json), result folder names, ~/.quantlean/config
lib/cli/engine-config.mjs   lean.json + environments → engine configuration (on top of lib/engine/config.mjs)
lib/cli/commands/*.mjs      init, create-project/delete-project, backtest, logs, config
lib/cli/templates/          lean.json, main.ts, research.ts, tsconfig.json, .vscode/launch.json
lib/loader/transpile.mjs    Babel: TS/TSX/ESM/CJS → CommonJS function, inline source maps
lib/loader/resolve.mjs      file name variants (index.*, as written, without extension) — single path resolution for the loader and the CLI
lib/loader/client-loader.mjs ClientLoader: eval with its own require, aliases, module cache, strategy class selection
lib/loader/project-env.mjs  .env (workspace → project), config/{setup,loader,alias}.config.*
lib/loader/override-module.mjs require('quantlean') from plain CommonJS → the CLI's library instance; Node hook for require of .ts/.tsx
lib/engine/job.mjs          shared engine job runner for worker_threads (worker.mjs) and child_process (process-host.mjs)
sample-data/                minimal data for `init` (SPY minute/hour/daily 2013-10, market-hours.json, symbol-properties, interest-rate.csv); built by scripts/build-sample-data.mjs
```

## Examples

`examples/` — one project per group of capabilities (`backtest-*`, `paper-*`, `live-*`), README in English with commands; the index and the "command/flag → example" table are in [examples/README.md](../examples/README.md). The example READMEs are executed by the `tests/examples` test ([03-testing.md](03-testing.md)), so every new CLI flag must appear in some example.

## Acceptance scenario (PLAN §9, Phase 5)

```bash
quantlean init                      # lean.json + data/ (sample-data) + storage/ + node_modules/quantlean → types for tsc
quantlean create-project "My Project"
quantlean backtest "My Project"     # results in "My Project/backtests/<yyyy-MM-dd_HH-mm-ss>/" in LEAN format
```

Verified end-to-end in `tests/cli/cli.test.mjs` in a temporary empty folder: result files (`<Class>.json`, `<Class>-order-events.json`, `<Class>-summary.json`, `log.txt`, `config`: the engine configuration of the run, `lean.json` flattened by the chosen environment plus the keys of the run, in the `Launcher/config.json` format LEAN reads, named as lean-cli names it; the only config file of a result folder, on Windows too, see "Windows paths"), the starter project's statistics equal `BasicTemplateAlgorithm` (End Equity 101691.92, 1 order), `tsc -p tsconfig.json` of the starter project = 0 errors, `--debug inspector` brings up the inspector on 9229.

## Commands

| Command | What it does | Differences from lean-cli |
|---|---|---|
| `init [-l typescript]` | `lean.json` (template — the `Launcher/config.json` format, with comments), `data/` from `sample-data`, `storage/`, link `node_modules/quantlean` → the installed package (for `"types": ["quantlean/types/globals"]` in tsconfig) plus `node_modules/.bin/quantlean` (`.cmd`/`.ps1` on Windows), so that `npx quantlean …` keeps working in the workspace | no QuantConnect login, no Python choice |
| `create-project NAME` (alias `project-create`) | `main.ts` (class `<Name>` extends QCAlgorithm, no imports), `config.json` `{"algorithm-language":"TypeScript","parameters":{},"description":"","local-id":N}`, `research.ts`, `tsconfig.json`, `.vscode/launch.json` (attach to 9229) | TypeScript is the only language; `research.ts` instead of `research.ipynb` |
| `delete-project PROJECT` | deletes the project folder (only one with `config.json`) | no cloud part |
| `backtest PROJECT [--output DIR] [-d/--detach] [--debug inspector] [--parameter NAME VALUE]… [--backtest-name TEXT] [--data-provider-historical Local] [--lean-config FILE] [--verbose]` | builds the engine config, loads `main.ts` through ClientLoader, prints the algorithm's Debug messages and `STATISTICS::` like LEAN, writes `log.txt`; exit code 1 on runtime error; `--verbose` — `Backtest step` lines (engine progress, from C#) and `bridge sweep` lines (steps, gc, released handles, from JS) once a second ([09-live.md](09-live.md)) | `--debug inspector` instead of `pycharm/ptvsd/vsdbg/rider`; `--detach` — a separate Node process with a `pid` file, not a container |
| `logs [--backtest\|--live\|--optimization] [--project P] [-f]` | `log.txt` of the last run (across the whole workspace or a project), `-f` — while the process from `pid` is alive | |
| `config get/set/unset/list` | `~/.quantlean/config` (overridden by `QUANTLEAN_HOME`): `default-language`, `engine-runtime`, `file-permissions`, `default-output-folder` | own keys, lean-cli format |

The commands `object-store *`, `library add/remove`, `report`, `research` (REPL + `--script`) were done after Phases 7–10 — see [13-research-report-tools.md](13-research-report-tools.md); they ship together with Phases 7–9.

## Engine configuration

`lean.json` is read as JSON with comments. Keys of the host (round 97, see `docs/09-live.md`, "Hangs, limits and the watchdog"): `algorithm-manager-time-loop-maximum` (minutes, 20) ends a backtest or a deployment whose engine thread does not return to its event loop (not applied to the data tools), `algorithm-creation-timeout` (seconds, 90; LEAN's own limit for the creation of the algorithm, round 109) bounds the loading phase before the first step, the boot of the runtime and the top level code of the strategy's modules, `maximum-runtime` (minutes, unbounded; a quantlean key, in LEAN the limit is a setup handler field) bounds a whole job, `live-brokerage-ready-timeout` (ms, 60000), `live-brokerage-sync-timeout` (ms, 60000), `live-brokerage-order-timeout` (ms, 10000), `live-brokerage-history-timeout` (ms, 300000) and `live-brokerage-transport-timeout` (ms, 60000; round 107: a brokerage thread silent for that long is frozen and the deployment ends), `live-deferred-timeout-ms` (ms, 60000; round 106: a live loop whose deferred continuation never runs, the twin of `backtest-deferred-timeout-ms`) bound a JavaScript brokerage's `initialize()`, its synchronous account calls, its update/cancel/lookup calls and its history calls; `live-data-provider-ready-timeout` (ms, 60000) bounds a data provider's `initialize()` and `live-brokerage-kill-switch-timeout` (ms, 60000) the wait for the brokerage's kill switch when the engine is lost (round 105). `live-brokerage-cash-sync-time` (New York time, `07:45`) and `live-brokerage-cash-synced-at-start` (true) steer the daily cash sync of a JavaScript brokerage (round 100). A key of its own: `http-timeout-ms` bounds every synchronous request of the engine (`download()`, a `RemoteFile` or `Rest` custom data source, `HttpClient`), 120000 unless set; a request that runs past it fails like any other download failure (an empty answer and a log line) and the step goes on. The top-level keys and those of the selected `environments.<env>` are merged into a flat dictionary (LEAN's own `environments` block is not passed through: the C# Config would apply the Docker set of handlers). Keys that belong to the Node engine (`*-handler`, `algorithm-language`, `algorithm-location`, `algorithm-type-name`, `algorithm-id`, `data-folder`, `results-destination-folder`, `object-store-root`, `cache-location`, `parameters`) are ignored in `lean.json` — the CLI sets them. Parameters: the project's `config.json` (`parameters`) + `--parameter NAME VALUE` (a string map in JSON, as LEAN reads it). `object-store-root` = `<workspace>/storage`, the download cache is `<workspace>/storage/cache`.

The result is written to `PROJECT/backtests/<yyyy-MM-dd_HH-mm-ss>/` (lean-cli name format; on collision a `-N` suffix); `--output` sets the folder explicitly; `default-output-folder` from `quantlean config` moves results to `<folder>/<project>/backtests/...` (`live/`, `optimizations/` alike), and the commands that read runs back look there too: `logs`, `report` (which also matches such a run back to its project for the name and description), `live stop` and the other live commands, the runtime estimate of `optimize --estimate` (round 110: the readers used to look under the project only, so with the option set `live stop` found no deployment to stop).

## ClientLoader

A port of the `@backtest-kit/cli` loader to the LEAN domain:

1. The file is read from disk and transpiled by Babel (`preset-env` for the current Node, `modules: commonjs`; `preset-typescript`; `preset-react` for `.tsx/.jsx`; `import.meta` is rewritten via `__filename`). Inline source maps + `process.setSourceMapsEnabled(true)` in the engine → stack traces and breakpoints on source lines.
2. The code is executed with `vm.compileFunction(code, ['exports','require','module','__filename','__dirname'])` — the usual CommonJS wrapper, modules are cached by absolute path, cycles get a partially filled `exports` (as in Node).
3. `require` order: alias table (`config/alias.config`) → `'quantlean' | 'lean' | 'AlgorithmImports'` (the bridge's `Lean` namespace, the same instance as the globals) → `./`, `../`, absolute paths → `compilerOptions.paths` of the project's `tsconfig.json` (`"@lib/*": ["lib/*"]`, relative to `baseUrl`; comments and trailing commas allowed, `extends` not followed; the first target that exists wins) → name of a top-level folder of the project or workspace (`shared`, `shared/util/strings`; excluded: `backtests live optimizations modules config node_modules data storage`) → built-in modules and `node_modules` via `createRequire(<project>/package.json)`.
   - **File name** (`lib/loader/resolve.mjs`, candidate list `GET_EXT_VARIANTS_FN` from `@backtest-kit/cli`): for a specifier `p`, tried in order are `p/index.<ext>` (barrel folder), `p`, `p.<ext>`, then `p` without a known extension and with each extension; extensions in the order `.cjs .mjs .ts .tsx .mts .cts .js .jsx .json`. So `./x`, `./x.ts`, `./x.js` (the tsc/ESM convention) and `./folder` lead to the same `x.ts`/`folder/index.ts`, one module instance in the cache; when both `x.ts` and `x/index.ts` exist, the barrel wins (as in backtest-kit). Only a known extension is stripped (`data.v2` is left alone). The same function resolves `config/*.config.*`, `modules/<name>.brokerage.*`, `modules/<name>.data.*` and the strategy file path in `quantlean backtest <file>` (`main.js` → `main.ts`).
   - **Node hook** (`registerTypeScriptRequire`, installed by the ClientLoader constructor): `Module._extensions` for `.ts .tsx .mts .cts .jsx` (Babel via `transpile`), and `Module._resolveFilename`, after `MODULE_NOT_FOUND` for a relative/absolute request, tries the same variants. So a plain `require` from `node_modules` or `createRequire` also loads TypeScript and understands `./x.js` → `x.ts`.
   - `import()` inside a strategy is turned by preset-env into a deferred `require` with the same resolution; `require.resolve` returns the file found.
4. The strategy class is picked from the module (`pickAlgorithmClass`): the module object itself when it is a class extending `QCAlgorithm` (CommonJS `module.exports = Strategy`), else the default export, else the only export extending `QCAlgorithm` (a base class another export extends does not count), else the export named by `algorithm-type-name`; with none, the error names the unexported class found in the source.
4. Project environment: the workspace `.env`, then the project `.env` with override (dotenv); `config/setup.config.*` (side effects), `config/loader.config.*` (default export — an async function, awaited before the strategy), `config/alias.config.*` (default export — a map or an async map factory); each is looked up in the project, then in the workspace.
5. `overrideModule('quantlean', Lean)` replaces `require('quantlean')` also for plain CommonJS dependencies in `node_modules` (`Module._cache` + a `Module._resolveFilename` hook): there is a single runtime instance.
6. Strategy class (`pickAlgorithmClass`): `default` export → the only export that extends `QCAlgorithm` → the export named by `algorithm-type-name` from `config.json`; when several exports extend `QCAlgorithm`, a class that another export extends is a base (`export abstract class BaseStrategy extends QCAlgorithm`) and the leaf is the strategy; two leaves need `algorithm-type-name`; if the class is declared but not exported, the error names it and asks for `export`.

The engine (`lib/engine/job.mjs`) calls `bindJsAlgorithm` → `installGlobals` → ClientLoader → `interop.CreateAlgorithm(instance)`; the TS ports of the regression harness (`tests/regression/typescript.test.mjs`) take the same path, so the loader is covered by the parity tests as well.

## Host independence

The engine's output must not depend on the machine: `Runtime.Initialize` (wasm host) fixes `CultureInfo.InvariantCulture` for the current and the default thread cultures, because the .NET runtime in wasm takes the host locale from Node's ICU (`LANG`/`LC_ALL`, the Windows user locale) and engine messages formatted with the current culture then read `completed in 1,28 seconds ... 3.943 data points`. Times cross the bridge as UTC fields (06-bridge.md), so `TZ` changes nothing in the results; the wall-clock stamps of the CLI log and the `backtests/<timestamp>` folder names are local time on purpose. Paths with spaces and non-ASCII letters are passed as arguments, never through a shell. `tests/cli/environment.test.mjs` checks all of this (03-testing.md).

### Windows paths

The engine is .NET published for `browser-wasm`, a Unix-flavoured runtime: `Path` knows `/` and roots paths at `/`, and the Emscripten file system (`NODERAWFS`, every call forwarded to Node's `fs`) resolves paths the POSIX way against its working directory. A Windows path (`C:\Users\...`) is not rooted for it, so `File.Exists` on the config failed, relative resolution built `D:\a\x/C:\Users\...`, and the first LEAN static initializer that touched a folder threw (`The type initializer for 'QuantConnect.Globals' threw an exception`, every backtest on the Windows runner). `lib/engine/host-paths.mjs` ([ADR-27](02-architecture-decisions.md#adr-27-the-wasm-runtime-sees-a-posix-view-of-the-windows-file-system)) gives the runtime a POSIX view of the Windows file system: `C:\Users\x` is `/C:/Users/x` and `\\server\share\x` is `/UNC/server/share/x`. The host translates at the three crossing points — the config (the path handed to `Init`, and the config's absolute paths translated and handed to `Init` as a string that the runtime lays over LEAN's `Config` in memory; until round 97 a translated copy `config.wasm` was written next to the original), the `fs` calls the Emscripten glue makes (the path arguments of Node's sync functions are translated back when they are runtime paths, and nothing else is touched), and the working directory the glue reports (`Module.FS.cwd`). JavaScript keeps Windows paths everywhere else, including when it reads what the engine wrote. On other platforms the layer is not installed.


The runtime spelling comes back in two forms. The engine spells a path `/C:/x`; Emscripten's `PATH` helpers are Node's own `path` module, which on a Windows host is `path.win32`, so every syscall that normalizes or joins its argument (`mkdir`, `rmdir`, `rename`, `unlink`, the `*at` family) hands the layer `\C:\x`, while `open` and `stat` pass the path through untouched. The layer recognizes both spellings (`isRuntimePath`). This was the cause of the first Windows runs failing in `LocalObjectStore.Initialize` with `IOException: Invalid argument: '/C:/.../storage'`: reads worked, the first `mkdir` reached Node as `\C:\...\storage`, an invalid Windows path (EINVAL).

Diagnostics: `QC_FS_TRACE=<file>` appends every failing call and every writing call through the layer (`[fs] mkdirSync(/C:/x -> C:\x) ok`, or `threw EINVAL`) to that file, synchronously, because the engine runs in a worker thread whose stderr is forwarded asynchronously and is lost when the worker ends. `scripts/windows-fs-probe.mjs` runs one C# algorithm with the trace on and prints Node's own answers for both path spellings; the CI workflow runs it on `windows-latest` with the `probe` dispatch input, the way to look at the Windows runner without a Windows machine. The research host (`quantlean research`) boots the runtime itself and goes through the same `prepareRuntimeConfig`. `QC_FS_EMULATE_WINDOWS=1` installs the layer on any host, to see what the runtime sends.

The one path the engine hands back to JavaScript, `resultsFolder` of the backtest summary, comes in the runtime spelling and is translated with `fromRuntimePath` in `lib/engine/job.mjs` before the CLI reads the result JSON from it (on Windows the files were there, and the CLI reported the statistics as null).

## Debugging (`--debug inspector`)

The inspector of a worker thread (`worker_threads` + `execArgv: ['--inspect-brk']`) is not reachable from outside the process — Node does not publish a port for a worker. So in debug mode the engine runs not in a worker but in a child process (`child_process.fork(lib/engine/process-host.mjs, …, { execArgv: ['--inspect-brk=9229'] })`), with the same message protocol (`lib/engine/job.mjs`). A JavaScript brokerage then runs inside that child process (its shared memory cannot cross processes), so when the child dies the parent runs the kill switch from a fresh instance of the brokerage (round 99, `docs/09-live.md`). The process waits for a debugger to attach before the first line; VS Code (`.vscode/launch.json`, attach 9229) sets breakpoints in `main.ts` via the source map. The CLI kills the child process on SIGINT/SIGTERM and on exit, so that a host stuck on `--inspect-brk` does not hold the port.

## Types in a project without `npm install`

The project's `tsconfig.json`: `"types": ["quantlean/types/globals"]`. Resolved through the package `exports` (`"./types/globals": {"types": "./types/globals.d.ts"}`); for this to work with a globally installed CLI, `init`/`create-project` create a link `<workspace>/node_modules/quantlean` to the installed package (symlink; on Windows — a junction). With a local `npm install quantlean` the link is not needed and is not created.

## Tests (`npm run test:cli`)

- `tests/cli/args.test.mjs` — the parser: positionals, `nargs: 2` + `multiple`, `--opt=value`, env defaults, usage errors, the exact `--help` text and `Usage/Try … --help/Error:` on error.
- `tests/cli/client-loader.test.mjs` — fixtures `tests/cli/fixtures/workspace`: `.env` with override, three `config/*.config.ts`, workspace folder aliases, relative imports, JSON, a module cycle, `node_modules`, `import.meta`, enum/parameter properties/TSX, strategy class selection and error messages — all without wasm (stub library). Name resolution: the exact `extensionVariants` list, `resolve-probe.ts` with every import spelling (`.js`→`.ts`, explicit `.ts`, no extension, barrel `widgets/index.tsx`, `both.ts` vs `both/index.ts`, `.mjs/.cjs`, json, `import()`), Node `require` of a `.ts` file and of a `./x.js` specifier.
- `tests/cli/cli.test.mjs` — the real engine in a temporary workspace: the acceptance scenario, `--backtest-name`/`--parameter`/`--output`/file path, runtime error → exit 1, TS syntax error with file name and line, `logs`, `config`, `delete-project`, `--help`, `--debug inspector`.

## The `live` group (Phase 7)

`quantlean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live <module> [--testnet] [--verbose] [-d]` and the commands for a running deployment `stop | liquidate | submit-order | cancel-order | update-order | add-security | command --data JSON` — `lib/cli/commands/live.mjs`. A deployment writes `PROJECT/live/<ts>/{config,log.txt,pid}`; the commands find the latest folder with a live `pid`, drop `command-<uuid>.json` (the LEAN command file format) and wait for `result-<uuid>.json`. Configuration — `liveEngineConfig` (`lib/cli/engine-config.mjs`), the brokerage table `LIVE_BROKERAGES` (only `Paper Trading` so far). `--testnet` — the JS brokerage sandbox ([10-brokerage.md](10-brokerage.md)), `--verbose` — `live step #N` lines once a second. Details — [09-live.md](09-live.md).

`--brokerage` also accepts a JavaScript brokerage (Phase 8): `brokerageName` or the module `modules/<name>.brokerage.ts`; its `static options` become command flags (`lib/cli/brokerage-modules.mjs`, `extendLiveDeployOptions` in `main.mjs` before argv parsing), values — flag → env → `lean.json` → default → prompt. See [10-brokerage.md](10-brokerage.md).

## Phase 9: optimize, data generate/download/import, build

| Command | What it does | Differences from lean-cli |
|---|---|---|
| `optimize PROJECT [--optimizer-config FILE \| --strategy … --target … --target-direction … --parameter NAME MIN MAX STEP…] [--constraint …] [--estimate] [--max-concurrent-backtests N] [--output DIR] [-d]` | a port of `QuantConnect.Optimizer` to JS (`lib/optimizer`), backtests in worker threads; `optimizations/<ts>/{optimizer-config.json, log.txt, <backtestId>/…}` | no Docker/`--image`; the wizard uses text prompts; `--estimate` from the project's last backtest |
| `data generate --start … [--end] (--symbol-count N \| --tickers A,B) [--security-type] [--resolution] [--data-density] [--include-coarse] [--market] [--random-seed] [--*-percentage] [--option-price-engine] [--volatility-model-resolution] [--chain-symbol-count]` | LEAN's `RandomDataGenerator` in wasm, writes to the workspace `data/` | same flags; validation before the engine starts |
| `data download --data-provider-historical MODULE --ticker A,B --resolution R [--security-type] [--market] [--data-type Trade,Quote,OpenInterest] --start … [--end] [--overwrite] [--retries N] [--retry-delay MS] [-y]` | `getHistory` of a JS provider → `LeanDataWriter` → LEAN zip in `data/` | the source is a JS module, not the QuantConnect Data Library (`--dataset` is ignored) |
| `init`, `create-project`, `delete-project`, `library add\|remove`, `logs`, `report`, `object-store *`, `config *` with `--verbose` | `Debug: …` for each step (`lib/cli/verbose.mjs`): which `lean.json` was taken, which files were read/written and how many bytes, how the project/key was resolved, which run was chosen and why, the npm command and its exit code, where the report name/description came from, how much HTML/PDF was written | lean-cli prints `logger.debug` with the same flag; without the flag the output is unchanged; engine commands have their own `--verbose` (engine log and step lines) |
| `data import --file PATH\|DIR --resolution R [--ticker] [--security-type] [--market] [--data-type] [--format csv\|json\|jsonl\|parquet\|xlsx] [--sheet] [--columns] [--map ROLE=COL] [--timezone data\|exchange\|IANA] [--time-format] [--bar-time start\|end] [--price-scale] [--delimiter] [--batch-rows N] [--overwrite] [--verbose]` | CSV/TSV, JSON, JSONL, Parquet, Excel (.xlsx), `.gz` of text formats → stream of row batches → bar/tick records → `LeanDataWriter` → LEAN zip in `data/` | an addition (not in lean-cli); columns by name, time with the data's time zone taken into account, memory bounded by `--batch-rows`, progress under `--verbose` |
| `build [--output DIR] [--source DIR] [--configuration Release\|Debug] [--skip-publish] [--skip-api]` | `dotnet publish` of `lean/Lean.Node` + a copy of AppBundle and XML docs + ApiGen; `config set engine-runtime` for a non-standard `--output` | own command (not in lean-cli) |

Details — [11-optimize-data-build.md](11-optimize-data-build.md).

## Remainder of Phase 5: research, report, object-store, library

| Command | What it does | Differences from lean-cli |
|---|---|---|
| `research PROJECT [--script [--file FILE]]` | the wasm engine in the CLI process, LEAN globals, `qb = new QuantBook()`; a Node REPL with line-by-line TypeScript or running `research.ts` | instead of Jupyter Lab in Docker; `--port`, `--no-open`, `-d`, `--data-provider-historical`, `--image`, `--update` are ignored with a warning; `history` is by dates (the QuantBook clock = now) |
| `report [--backtest-results FILE] [--live-results FILE] [--report-destination FILE] [--strategy-name/-version/-description] [--css] [--html] [--overwrite] [--pdf]` | HTML from a backtest result: the LEAN Report Creator template and CSS, SVG charts in JS; PDF via Playwright | no Docker; leverage/exposure/asset allocation come from the result series (see 13) |
| `object-store get\|set\|list\|ls\|delete\|properties` | files of the workspace `storage/` in the `LocalObjectStore` layout | lean-cli's local commands only open the folder |

The workspace `storage/cache` is the engine's `cache-location`: map and factor files the data provider downloads, and under `storage/cache/remote-files` the `RemoteFile` custom data sources, one file per URL named by its MD5 and kept across backtests (a URL without the date in it is never refreshed until the file is deleted). `Rest` sources and `download()` are not cached by the engine; `examples/backtest-cached-sentiment-api` and `tests/strategies/fixtures/modules/http-cache.ts` show a cache over the object store.
| `library add PROJECT NAME [--version] [--no-local]` / `remove` | an npm package or a local folder in the project's `package.json` + `npm install` | instead of NuGet/PyPI |

Details — [13-research-report-tools.md](13-research-report-tools.md).
