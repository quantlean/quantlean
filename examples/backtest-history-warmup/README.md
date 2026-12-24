# backtest-history-warmup

`history(symbol, periods | span | start..end, resolution)` for past bars at any point of the algorithm, `setWarmUp` to
replay data before the start date (indicators and `RollingWindow`s are ready when trading begins), `isWarmingUp` and the
`onWarmupFinished` hook.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /daily history 2013-10-0\d close=/ -->
<!-- test: expect /warm-up finished at .* SMA ready=true/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean backtest PROJECT`
