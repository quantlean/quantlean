# quantlean

[QuantConnect LEAN](https://github.com/QuantConnect/Lean) for Node.js: backtest, optimize and live-trade **TypeScript strategies** with the real LEAN engine, running as WebAssembly inside Node. No Docker, no .NET SDK, no Python: `npm install -g quantlean` is the whole setup (the package ships the prebuilt WebAssembly engine; the command is `quantlean`).

- The full LEAN engine (algorithm framework, securities, indicators, brokerage models, result handlers) compiled to wasm with the .NET `browser-wasm` runtime and loaded in a worker thread.
- Strategies are TypeScript (or JavaScript) classes extending `QCAlgorithm`, with the complete LEAN API typed in `types/globals.d.ts` (generated from the engine's own metadata and XML docs).
- A command line compatible with [lean-cli](https://github.com/QuantConnect/lean-cli): `init`, `create-project`, `backtest`, `optimize`, `research`, `report`, `live deploy|stop|submit-order|cancel-order|liquidate`, `data generate|download|import`, `object-store`, `library`, `logs`, `config`.
- Brokerages and live data feeds are JavaScript modules (`modules/<name>.brokerage.ts`, `modules/<name>.data.ts`) with a small contract; a paper brokerage and a replay data feed are included.
- Results are LEAN results: the same JSON files, statistics and log format lean-cli produces, so existing tooling keeps working.

The engine is a patched LEAN (patches are conditional on running in wasm and keep behaviour identical: the regression corpus of LEAN's own algorithms is replayed against their expected statistics in this repository's tests).

## Requirements

- Node.js 20 or newer (22 recommended). Linux, macOS and Windows: the engine bundle is platform independent.
- About 70 MB on disk for the package (the wasm runtime is 60 MB).

## Quick start

```bash
npm install -g quantlean
mkdir my-quant && cd my-quant
quantlean init --language typescript      # lean.json, data/ with sample data, tsconfig for the LEAN typings
quantlean create-project "My Project"     # My Project/main.ts, config.json, research.ipynb placeholder
quantlean backtest "My Project"           # → My Project/backtests/<timestamp>/ with LEAN result files
```

The generated `main.ts`:

```ts
export class MyProject extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 1);
      this.debug('Purchased Stock');
    }
  }
}
```

Every LEAN type is a global (`QCAlgorithm`, `Resolution`, `Slice`, `SimpleMovingAverage`, `OrderStatus`, ...), with camelCase members as in LEAN's Python API; `import { ... } from 'quantlean'` works too. The engine runs each backtest in its own worker thread, so an infinite loop or a crash in a strategy never takes the CLI down.

## Commands

| Command | Description |
|---|---|
| `quantlean init [--language typescript\|javascript]` | Create a workspace: `lean.json`, `data/` (sample SPY data, market hours, symbol properties), TypeScript configuration. |
| `quantlean create-project NAME` | Create a project with a sample strategy and `config.json`. |
| `quantlean backtest PROJECT [--output DIR] [--parameter NAME VALUE]... [--debug local-platform] [-d]` | Run a backtest; results in `PROJECT/backtests/<timestamp>/`. |
| `quantlean optimize PROJECT [--strategy "Grid Search"\|"Euler Search"] [--target "Sharpe Ratio"] [--target-direction max\|min] [--parameter NAME MIN MAX STEP]... [--constraint "Drawdown < 0.25"]... [--estimate] [--max-concurrent-backtests N]` | Parameter optimization with LEAN's Grid and Euler search strategies, backtests running in parallel workers; results in `PROJECT/optimizations/<timestamp>/`. |
| `quantlean live deploy PROJECT --brokerage NAME --data-provider-live NAME [--testnet] [--verbose] [-d]` | Live trading with a JavaScript brokerage and data feed module (`Paper Trading` and `replay` are built in); `--testnet` targets the sandbox of a brokerage that declares one, `--verbose` prints a step line every second. |
| `quantlean live stop\|liquidate\|submit-order\|cancel-order\|update-order PROJECT ...` | Control a running deployment through command files, like lean-cli. |
| `quantlean data generate --start yyyyMMdd --symbol-count N [--resolution Minute] [--security-type Equity] ...` | Random market data with LEAN's RandomDataGenerator. |
| `quantlean data download --data-provider-historical MODULE --ticker A,B --resolution Minute --start yyyyMMdd [--end yyyyMMdd]` | Historical data from a JavaScript data provider module written as LEAN zip files into `data/`. |
| `quantlean data import --file spy.csv --ticker SPY --resolution Daily [--security-type Equity] [--map "time=Date,close=Adj Close"] [--timezone UTC]` | A CSV, JSON, JSONL, Parquet or Excel dataset (text files may be `.gz`; columns recognized by name: time/date, open, high, low, close, volume, bid/ask sides, price) streamed in batches and written as LEAN zip files into `data/`; `--verbose` shows the progress. |
| `quantlean logs [--backtest\|--live\|--optimization] [--project NAME]` | Show the latest log. |
| `quantlean config set\|get\|list\|unset` | User settings (`default-language`, `engine-runtime`, ...). |
| `quantlean research PROJECT [--script]` | A Node REPL with the LEAN API as globals and `qb`, a QuantBook, on the engine; `--script` runs the project's `research.ts`. |
| `quantlean report [--backtest-results FILE] [--report-destination FILE] [--pdf]` | HTML report of a backtest in the LEAN Report Creator layout with SVG charts (PDF with Playwright). |
| `quantlean object-store get\|set\|list\|delete\|properties KEY` | The local object store (`storage/`), shared with `this.objectStore` of strategies. |
| `quantlean library add\|remove PROJECT NAME` | npm packages (or local folders) as project dependencies, importable from strategies. |
| `quantlean build` | Rebuild the wasm engine from a source checkout (needs the .NET 10 SDK; not needed for using the package). |

`quantlean COMMAND --help` lists every option. Project layout, `config.json` parameters (`this.getParameter('name')`), `lean.json` and the `backtests/`, `live/`, `optimizations/` folders follow lean-cli so projects can move between the two.

## Writing brokerages and data feeds

A live deployment loads two modules from the workspace or the project:

```ts
// modules/my.data.ts — a live data feed
import type { LeanDataProvider, LiveEngine, LiveSubscription } from 'quantlean/types/live';

export default class MyData implements LeanDataProvider {
  private engine!: LiveEngine;
  initialize(engine: LiveEngine) { this.engine = engine; }
  subscribe(sub: LiveSubscription) { /* start a stream, then this.engine.pushTradeBars(sub.symbolId, bars) */ }
  unsubscribe(sub: LiveSubscription) {}
  // optional: lets `quantlean data download --data-provider-historical my` use this module
  async getHistory(request) { return null; }
}
```

```ts
// modules/my.brokerage.ts — a brokerage
import { LeanBrokerage } from 'quantlean/live';

export default class MyBrokerage extends LeanBrokerage {
  async connect() { /* ...; */ this.emit('connected'); }
  async placeOrder(order) { /* send; */ this.orderEvent(order, 'Submitted'); return true; }
  async cancelOrder(order) { return true; }
  async updateOrder(order) { return false; }
  async getCashBalance() { return [{ currency: 'USD', amount: 100000 }]; }
  async getAccountHoldings() { return []; }
  async getOpenOrders() { return []; }
}
```

The engine asks the brokerage synchronously from the wasm thread (orders, balances, holdings) through a bridge that keeps the asynchronous JavaScript side free: a brokerage can `await` network calls while LEAN waits for the answer. Market data is pushed and delivered to `onData` on the next engine step (100 ms by default).

## Examples

[`examples/`](examples/) holds self-contained projects, one per feature group: `backtest-*` (indicators, orders, consolidators,
universes, crypto/forex/futures/options data, custom datasets and data types, libraries, multi-file TypeScript, reports,
research), `paper-*` (replayed bars with every live command, HTTP data adapters for Yahoo Finance and Binance Vision) and
`live-*` (a simulated exchange brokerage, a REST brokerage template). Each has a `package.json` depending on `quantlean`
and an English README whose commands double as the test suite (`npm run test:examples`). The index in
[`examples/README.md`](examples/README.md) maps every CLI command and option to the example that shows it.

## How it works

- `lean/Lean.Node` is a .NET project that references the LEAN engine and publishes it for `browser-wasm`; small, wasm-only patches to LEAN replace threads with a step-based loop (the engine advances on a timer instead of running blocking threads).
- `lib/engine` boots the runtime in a worker thread, feeds it a lean-cli style configuration and streams logs and result packets back.
- `lib/bridge` is the JavaScript ↔ C# object bridge: strategies are plain classes; the engine calls `initialize`, `onData`, scheduled events, indicator callbacks and so on through proxies with overload resolution, and every LEAN object is reachable as a typed proxy.
- `lib/loader` compiles TypeScript strategies and modules (`.ts`/`.tsx`) with Babel at load time (no build step); imports resolve like TypeScript and Node expect them to (`./x`, `./x.ts`, `./x.js` for `x.ts`, folder barrels `index.*`, `.mjs`/`.cjs`/`.json`), with `.env` files and `config/*.config.*` hooks for workspace customization.

The design, the patch list, the test strategy and the work log are documented in [`docs/`](docs/) (in English).

## Development

```bash
git clone https://github.com/leanjs-dev/leanjs && cd leanjs && npm install
node scripts/apply-patches.mjs      # clones LEAN into lean/upstream and applies lean/patches
npm run build:runtime               # dotnet publish with AOT → runtime/ (needs the .NET 10 SDK with the wasm-tools workload; ~7 min on 4 cores)
node bin/quantlean.mjs build --interpreter   # the 2-minute interpreter build for development (backtests 2-4× slower)
npm run gen:api                     # api-manifest.json + types/globals.d.ts from the published assemblies
npm test                            # vitest: bridge, CLI, live, optimizer, regression smoke
npm run test:examples               # runs the README of every example in examples/
QC_REGRESSION=all npm run test:regression   # all LEAN regression algorithms against their expected statistics
```

Continuous integration (`.github/workflows/ci.yml`) builds the WebAssembly runtime on every push to `main`, runs the test
matrix against it and, on a `v*` tag, publishes the npm package with the prebuilt runtime inside, so installing the package
never requires the .NET SDK.

## License

MIT. LEAN is Apache 2.0, © QuantConnect Corporation; the engine bundle in this package is a build of LEAN with the patches in `lean/patches/`.
