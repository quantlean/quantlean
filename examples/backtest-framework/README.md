# backtest-framework

LEAN's Algorithm Framework from TypeScript: `setUniverseSelection`, `setAlpha` (a composite of LEAN's `EmaCrossAlphaModel`
and a custom `AlphaModel` subclass), `setPortfolioConstruction`, `setExecution` and `setRiskManagement`. The custom model
overrides `update` and `onSecuritiesChanged` like a C#/Python model would.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /insights generated: \d+, orders: \d+/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean backtest PROJECT`
