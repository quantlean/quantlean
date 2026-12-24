# backtest-indicators

Indicators built with the `QCAlgorithm` helpers (`ema`, `sma`, `rsi`, `bb`), a warm-up period so they are ready on the first
bar, an indicator `updated` event and custom charts (`plot`). The README also shows the two ways of watching a long run:
`--verbose` step lines and a detached run followed with `logs -f`.

## Run

```bash
npm install
npx quantlean init --language typescript
```

`--verbose` prints the engine log and, about once a second, a `Backtest step` line with the algorithm time, the progress,
the equity and the order count, so a long or stuck backtest shows where it is:

<!-- test: expect /Backtest step/ -->
<!-- test: expect /slow SMA updated/ -->
```bash
npx quantlean backtest . --verbose
```

A detached run returns immediately (the backtest keeps running in its own process, a `pid` file sits in the output folder)
and `logs --follow` tails the log until the run ends:

<!-- test: expect /Successfully started|started the backtest/i -->
```bash
npx quantlean backtest . --detach --output ./backtests/detached
npx quantlean logs --backtest --project . -f
```

## CLI reference used

- `quantlean backtest PROJECT --verbose`
- `quantlean backtest PROJECT -d|--detach --output DIRECTORY`
- `quantlean logs --backtest --project PROJECT -f|--follow`
