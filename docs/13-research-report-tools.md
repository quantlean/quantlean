# research, report, object-store, library (remainder of Phase 5)

Four lean-cli commands deferred when Phase 5 was closed (see 07-cli.md) were done after Phases 7–10, once the parts they need appeared: QuantBook in the wasm build, the engine result format, `storage/` as `object-store-root`, `ClientLoader` with `require` from the project.

## `quantlean research PROJECT` — Node REPL with QuantBook

lean-cli starts Jupyter Lab in Docker; here the notebook is the terminal. The command (`lib/cli/commands/research.mjs`):

1. Builds the engine config as for a backtest (`backtestEngineConfig`), adding the Node system handler types (`messaging-handler`, `job-queue-handler`, `api-handler`, `lean-manager-type` → `QuantConnect.Node.Providers.*`): the backtest runtime creates them in code, while `QuantBook` builds them via `LeanEngineSystemHandlers.FromConfiguration`, and without these keys it looked for `QuantConnect.Messaging.Messaging`, which is not in the build.
2. Boots the wasm runtime **on the main thread** of the CLI (`bootRuntime`), `Init(config)`, `installGlobals(bridge)` — all LEAN types are global, as in a strategy, `ClientLoader` with the project's `.env`/`config/*.config`.
3. `qb = new QuantBook()` — a C# object via the bridge; `--script` executes the project's `research.ts` (or `--file FILE`), the default-export function is called with `qb` and awaited; otherwise — `node:repl` with `useGlobal: true` and a custom `eval`: the line is transpiled by Babel as the project's `__repl__.ts` (TypeScript, `import` → `require` from the project), `vm.runInThisContext` (lexical declarations persist between lines), incomplete input → `repl.Recoverable`, `await` in a line → wrapped in an async IIFE (declarations from such a line are not preserved — a limitation). `writer` prints the `toString()` of LEAN proxies (Symbol → ticker). The `.qb` command creates a new QuantBook.
4. On completion — an explicit `process.exit` (0; on a script or REPL error — 1 with a message to stderr): the .NET runtime holds timers, otherwise the process does not exit. A nonexistent `--file` is rejected before the runtime starts.

QuantBook in wasm: the sources `Research/*.cs` (QuantBook, FutureHistory, OptionHistory) are compiled into `Lean.Node` (the `QuantConnect.Research` project itself pulls in Plotly.NET/F# — not needed). The `QuantBook.cs` patch under `IsBrowser()`: the static constructor does not initialize Python (`_isPythonNotebook = false`), the constructor does not import pandas and does not call `SetPandasConverter()` (the static constructor of `PandasConverter` does `Py.Import("pandas")`). The Python overloads (`PyObject`) remain in the type but are not resolved from JS — the bridge picks the overloads with ordinary types (`History(Symbol, DateTime, DateTime, Resolution?)` → `IEnumerable<TradeBar>`, iterable with `for…of`/spread).

The QuantBook clock is "now" (`SetStartDate(UtcNow)` as in LEAN): `qb.history(symbol, 10, Resolution.Daily)` counts 10 bars back from today and on the 2013 sample data yields 0 bars; the `research.ts` template and the documentation ask for history by dates. `--port`, `--no-open`, `-d`, `--data-provider-historical`, `--image`, `--update` are accepted and ignored with a warning.

Execution time: `research --script` on the sample data — about 4 s (wasm start + QuantBook ≈ 2.5 s).

## `quantlean report` — report in JS

PLAN.md: "The HTML is built in JS from the LEAN result (`QuantConnect.Report` is tied to Python charts and is not ported)". Implementation (`lib/report/`):

- `assets/template.html`, `assets/report.css` — **copies** of the LEAN Report Creator template and styles (Apache-2.0, `assets/NOTICE.md`): the same markup, the same `{{$...}}` placeholders, the "crisis" and "parameters" pages (blocks `<!--crisis … crisis-->`, `<!--parameters … parameters-->`). In `<img src="{{$PLOT-…}}">`, `data:image/svg+xml;base64,…` is substituted instead of matplotlib PNGs.
- `charts.mjs` — SVG without dependencies: a line chart with a date axis and bands (drawdowns), bars, a histogram, a heatmap of monthly returns, a pie chart.
- `report.mjs` — data extraction from the engine result and the formulas of the `Report/ReportElements/*` elements:

| Report element | Source in `<id>.json` / formula |
|---|---|
| Runtime Days | days between the first and last point of `charts["Strategy Equity"].series.Equity` (candles → close) |
| CAGR | `totalPerformance.portfolioStatistics.compoundingAnnualReturn` when the result carries it (the engine's own figure, the same number as "Compounding Annual Return" of the statistics); `(last/first)^(1/years) − 1` over the equity curve (`CompoundingAnnualPerformance`, years = days / 365) for a result without portfolio statistics |
| Turnover, Drawdown, Drawdown Recovery, Sharpe, Sortino, PSR, Information Ratio | `totalPerformance.portfolioStatistics` (fallback — `statistics`) |
| Trades per Day | number of orders / days between the first and last order (`TradesPerDayReportElement`) |
| Capacity | `statistics["Estimated Strategy Capacity"]` → 2 significant digits, then K/M/B (`RoundToSignificantDigits(2).ToFinancialFigures()`) |
| Markets | security types of the orders (`securityType`) |
| Cumulative Returns | equity and `charts.Benchmark` normalized to the start (daily resample, last point of the day) |
| Daily / Monthly / Annual Returns | percentage changes of the daily series; month = last day of the month against the last day of the previous month; year — likewise. **Deviation**: LEAN's elements measure a month or a year from its own first point to its last (`TotalReturns` of the group), which drops the return between the last point of one period and the first of the next; here the periods chain, so the monthly returns compound to the annual one |
| Returns per Trade | `closedTrades`: `±(exit − entry)/entry` by direction (`ReturnsPerTradeReportElement`), histogram |
| Drawdown | underwater curve `equity/cummax − 1`, the five worst periods highlighted |
| Rolling Beta | cov/var of daily returns against the benchmark, windows of 132 and 252 days (`Rolling.Beta`) |
| Rolling Sharpe | mean/std·√tradingDaysPerYear over windows of 6·22 and 12·22 days (`Rolling.Sharpe`; **deviation**: LEAN's windows are calendar months and its risk free rate comes from the interest rate provider, here 0); a window of one constant return is 0, not the floating point residue of its standard deviation |
| Leverage | **deviation**: the sum of the `charts["Portfolio Margin"]` series (margin used, %) — LEAN computes leverage via `PortfolioLooper` (a mini-engine with price history), which is not carried over here |
| Exposure | the `charts.Exposure` series (Long/Short Ratio by security type) — LEAN also uses `PortfolioLooper` |
| Asset Allocation | **deviation**: turnover shares from `charts["Assets Sales Volume"]` (fallback — sums of `orders[].value`) instead of the time-averaged position sizes |
| Crisis events | the list from `Report/Crisis.cs`; pages for events that overlap the backtest period (otherwise the page is hidden) |
| Parameters | `algorithmConfiguration.parameters`, two per row |
| Live columns | with `--live-results`: the same KPIs for the live result, the live curve continues the backtest's cumulative return |

CLI (`lib/cli/commands/report.mjs`): lean-cli flags (`--backtest-results`, `--live-results`, `--report-destination` (default `./report.html`), `--strategy-name/-version/-description`, `--css`, `--html`, `--overwrite`, `--pdf`; `-d`, `--image`, `--update` are accepted and ignored). Without `--backtest-results` — the latest backtest among the workspace projects, the `<id>.json` file with `charts`. The default name and description come from the project folder (`config.json`), as in lean-cli. `--pdf` — printing the HTML via Playwright (`playwright` is looked up from cwd, then from the package), otherwise a clear error.

## `quantlean object-store get|set|list|ls|delete|properties`

The local lean-cli store is the workspace's `storage/`; the lean-cli commands for it merely open the folder in the file explorer. Here the commands work with the files directly in the `LocalObjectStore` layout (key = relative path, `NormalizePath`: leading dots/separators are trimmed, `\` → `/`, the `..` component is forbidden, as in `HasParentComponent`). `set KEY PATH|-`, `get KEY [--destination-folder DIR]` (default — to stdout), `list [PREFIX]`/`ls`, `delete` (empty folders are removed), `properties` (size, date, path, preview). The engine uses the same folder (`object-store-root` = `<workspace>/storage` in `engine-config.mjs`), so `this.objectStore.read('key')` in a strategy sees what the CLI put there, and a `save` from the strategy is visible to `get` after the backtest (LocalObjectStore flushes to disk on Dispose).

## `quantlean library add|remove PROJECT NAME [--version] [--no-local]`

lean-cli adds NuGet/PyPI packages; here a library is an npm package: the project's `package.json` (created on the first `add`: `private`, `type: module`), `dependencies[NAME] = ^latest` (version via `npm view NAME version`) or `--version`, then `npm install` in the project folder (except with `--no-local`). A local library (a folder with `package.json`/`index.ts`/`main.ts`, e.g. `Library/Utils`) is added as a `file:` dependency; for a folder without `package.json` one is created. `ClientLoader` resolves `require` from the project's `package.json`, so `import ms from 'ms'` in a strategy works after `add`. `remove` drops the dependency and reinstalls (cleans `node_modules/NAME`).

## Tests — `tests/cli/tools.test.mjs`

- object-store: set/get/list/properties/delete/`--destination-folder`, key normalization (`/sub\dir/x` → `sub/dir/x`, `../x` — error), a strategy reads a key from the CLI and writes its own, `get` sees what was written.
- library: `add ms --version 2.1.3` → `package.json`, `node_modules`, a strategy with `import ms from 'ms'` prints `172800000`; a local folder → `file:../Library/Utils`; `remove`; errors.
- report: a backtest of an SMA strategy with parameters → the report of the latest backtest (project name, description from `config.json`, all placeholders filled, ≥12 SVGs, KPIs, parameters page, crisis page hidden), `--overwrite` protection, `--strategy-name`; `--pdf` via Playwright (skipped if Playwright is unavailable).
- research: `--script` (SPY bars by dates), REPL via stdin (TS declarations, `history` by dates, an import error does not crash the REPL), nonexistent `--file`, the `--port` warning.

## Limitations

- REPL without Jupyter: no charts and no DataFrame; `History` returns LEAN objects (iterable), the pandas overloads are unavailable.
- `report`: leverage and exposure come from the result series, not from `PortfolioLooper`; asset allocation is by turnover; `--live-results` is supported to the extent of KPIs + the equity curve.
- `library`: only npm/local folders; lean-cli's NuGet/PyPI make no sense for TS projects.
