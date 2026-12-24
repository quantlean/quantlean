# backtest-consolidators

Aggregating minute bars into larger ones: the `consolidate()` helper with a handler, a LEAN consolidator class
(`TradeBarConsolidator`) registered with the subscription manager and wired to an indicator with `registerIndicator`, and a
consolidator written from scratch in TypeScript by extending `JsConsolidator` (the counterpart of LEAN's
`PythonConsolidator`): `update(data)`, `scan(time)`, `this.workingData`, `this.onDataConsolidated(bar)`.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /consolidated bars: 15m=\d+ hourly=\d+ volume=\d+/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean backtest PROJECT`
