# leanjs

> QuantConnect [LEAN](https://github.com/QuantConnect/Lean) engine for Node.js. Backtesting and live trading in TypeScript, powered by the LEAN C# core compiled to WebAssembly.

[![npm](https://img.shields.io/npm/v/leanjs.svg)](https://www.npmjs.com/package/leanjs)
[![license](https://img.shields.io/npm/l/leanjs.svg)](./LICENSE)

## What it is

`leanjs` ports the LEAN engine (the open-source core behind QuantConnect) to Node.js. The C# core is compiled to a single cross-platform `.wasm` bundle (Mono runtime, .NET 10 `browser-wasm` target) and exposed to JavaScript through a generated, typed, `camelCase` API. No .NET SDK, no Docker, no cloud: `npm install` and run.

Design goals:

- **Same API as LEAN.** Strategies, framework models (alpha, portfolio, risk, execution, universe), custom indicators and custom data port almost mechanically from Python: `self` → `this`, `snake_case` → `camelCase`, the rest is the LEAN API you already know.
- **Backtest and live.** Both modes share one strategy class. Backtests run inside `worker_threads` for parallelism; live mode drives the engine step by step from the Node event loop.
- **Brokers in plain JS.** Live brokerages and data feeds are ordinary JavaScript classes using `ws`, `undici`, or any npm library. They push ticks and order events into the engine; the engine calls back for orders and account state.
- **Fully typed.** `types.d.ts` is generated from the LEAN assemblies with JSDoc from the XML docs, so `tsc` catches typos in member names and argument types.

## Planned usage

Strategy (the same class for backtest and live):

```ts
import 'leanjs/globals';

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

Brokerage (plain JS on the main thread, the engine never blocks it):

```ts
import { LeanBrokerage, type OrderSnapshot, type HistoryRequest } from 'leanjs/live';

export class MyExchange extends LeanBrokerage {
  readonly name = 'MyExchange';
  readonly accountBaseCurrency = 'USDT';

  async connect() {
    // open websocket, then on each trade:
    // this.emitTick({ symbol, time, price, quantity, tickType: TickType.Trade });
    // on private channel events:
    // this.emitOrderEvent({ ... }); this.emitAccountChanged({ ... });
  }
  subscribe(symbols, tickTypes) { /* subscribe to the stream */ }
  async placeOrder(o: OrderSnapshot) { /* REST */ return true; }
  async cancelOrder(o: OrderSnapshot) { return true; }
  async getCashBalance() { return [{ currency: 'USDT', amount: 1234.5 }]; }
  async getAccountHoldings() { return []; }
  async getOpenOrders() { return []; }
  async getHistory(req: HistoryRequest) { return []; }
}
```

CLI:

```sh
npx leanjs backtest ./strategy.ts --data ./data
npx leanjs live ./strategy.ts --brokerage ./my-exchange.ts
```

A backtest prints statistics to the console and writes charts, orders and statistics as JSON to `./results/` in the LEAN `BacktestingResultHandler` format. Live mode runs the engine in a worker thread, the brokerage on the main thread, and stops cleanly on `SIGINT` with `onEndOfAlgorithm`.

## Porting from Python

| Python (LEAN PEP8 API) | TypeScript (leanjs) |
|---|---|
| `class MyAlgo(QCAlgorithm):` | `class MyAlgo extends QCAlgorithm {` |
| `self.add_equity("SPY", Resolution.MINUTE)` | `this.addEquity('SPY', Resolution.Minute)` |
| `def on_data(self, data: Slice):` | `onData(data: Slice) {` |
| `data[symbol]`, `data.bars[symbol]` | `data.get(symbol)`, `data.bars.get(symbol)` |
| `data.contains_key(symbol)` | `data.has(symbol)` |
| `self.schedule.on(self.date_rules.every_day(), self.time_rules.at(9, 30), self.rebalance)` | `this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(9, 30), () => this.rebalance())` |
| `self.history(symbol, 10, Resolution.DAILY)` → `DataFrame` | `this.history(symbol, 10, Resolution.Daily)` → `TradeBar[]` |
| `self.history[TradeBar](symbol, 10)` | `this.history(TradeBar, symbol, 10)` |
| `timedelta(minutes=5)` | `TimeSpan.fromMinutes(5)` |
| `datetime(2020, 1, 1)` / `self.time` | `new Date(Date.UTC(2020, 0, 1))` / `this.time` |
| `class MyIndicator(PythonIndicator)` | `class MyIndicator extends JsIndicator` |
| `class MyData(PythonData)` | `class MyData extends JsData` |
| `Resolution.MINUTE`, `OrderStatus.FILLED` | `Resolution.Minute`, `OrderStatus.Filled` |
| `None`, `True`, `is None` | `null`, `true`, `=== null` |
| `pandas` / `numpy` in a strategy | not supported; typed arrays or any npm library |
| Cloud brokerage (`lean live --brokerage ...`) | your own class `extends LeanBrokerage` |

## Architecture in brief

- **One wasm bundle.** LEAN `Common`, `Algorithm`, `Algorithm.Framework`, `Indicators`, `Engine`, `Brokerages` and friends are built with `dotnet publish -r browser-wasm`. The core has no native code and all NuGet dependencies are managed, so the bundle is the same on Linux, macOS and Windows.
- **Single-threaded inside wasm.** Background threads and blocking waits in LEAN (`Isolator`, result handler threads, `LiveSynchronizer.Wait`, real-time handler loop) are replaced with step functions (`PumpOnce`, `Tick`, `TryGetTimeSlice`) driven from JS. Parallelism comes from Node `worker_threads`: one wasm instance per worker.
- **Bridge.** A handle-based object registry, a marshaller for the JS ↔ C# boundary, and an overload resolver that maps `camelCase` names to C# members. JS proxy classes are generated at runtime from an API manifest.
- **Python removed.** `pythonnet` is stripped from the fork; `AlgorithmPythonWrapper` and the Python duck-typing wrappers are mirrored as JS wrappers (`AlgorithmJsWrapper`, `JsIndicator`, `JsData`, framework model wrappers).
- **Live topology.** Engine in a worker, brokerage on the main thread, events over `MessagePort` (ticks batched as `Float64Array`), and a `SharedArrayBuffer` + `Atomics` bridge for the few calls LEAN makes synchronously (`getCashBalance`, `getAccountHoldings`, `getOpenOrders`, `getHistory`, `lookupSymbols`). A single-threaded mode is available for debugging and paper trading.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 | Fork LEAN, `browser-wasm` skeleton, JS interop round-trip under Node | planned |
| 1 | LEAN core compiles and links to wasm without Python | planned |
| 2 | C# backtest runs under Node without threads, stats match `ExpectedStatistics` | planned |
| 3 | JS ↔ C# bridge, `QCAlgorithm` subclassing from TS | planned |
| 4 | API generator: `types.d.ts`, manifest, `globals`, duck-typing wrappers | planned |
| 5 | Parity corpus: ports of `Algorithm.Python` with expected statistics | planned |
| 6 | Step-driven live loop in C# with `PaperBrokerage` and replay | planned |
| 7 | `LeanBrokerage` contract, JS brokers, worker topology, live CLI | planned |
| 8 | Distribution: `npm pack`, AOT build, CI, cross-platform smoke tests | planned |

## Known limitations (by design)

- Mono interpreter is slower than the .NET JIT; AOT narrows the gap. Hot paths belong in C# indicators and consolidators, not in per-tick JS.
- wasm32 memory ceiling is 4 GB per instance. Large minute-resolution universes are split across workers.
- `decimal` crosses the boundary as `double`.
- `History` returns arrays of bars (or columnar typed arrays), not a pandas `DataFrame`.
- Not intended for HFT. Minute and second resolution strategies are the target.

## Current package contents

Until the first real release the package exports only metadata:

```js
import lean from 'leanjs';
console.log(lean.about());
// leanjs@0.0.1 is a placeholder. The LEAN-on-Node.js runtime is under construction: https://github.com/qc-lean/leanjs
```

## License

MIT. LEAN is © QuantConnect Corporation and licensed under Apache 2.0; this project is an independent port and is not affiliated with QuantConnect.
