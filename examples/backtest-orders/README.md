# backtest-orders

All order types of LEAN from TypeScript (`marketOrder`, `limitOrder`, `stopMarketOrder`, `stopLimitOrder`,
`marketOnOpenOrder`, `marketOnCloseOrder`), order tickets (`update` with `UpdateOrderFields`, `cancel`), the order events
reaching `onOrderEvent`, and a brokerage model with its fees. The second run shows how to debug a strategy with the Node
inspector.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /orders: \d+, still open/ -->
<!-- test: expect /StopMarket Filled|StopLimit Filled|MarketOnClose Filled/ -->
```bash
npx quantlean backtest .
```

Debugging: the engine waits for a debugger on port 9229 before the strategy starts. Attach from VS Code with the included
`.vscode/launch.json` ("Attach to quantlean backtest --debug inspector") or from Chrome at `chrome://inspect`; breakpoints
land on the TypeScript lines (inline source maps).

<!-- test: skip -->
```bash
npx quantlean backtest . --debug inspector
```

## CLI reference used

- `quantlean backtest PROJECT --debug inspector`
