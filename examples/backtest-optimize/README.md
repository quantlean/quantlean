# backtest-optimize

`quantlean optimize` runs a project over a grid of parameter values in parallel engine workers and selects the best run by a
statistic. Two ways to configure it: command line options (`--strategy ... --target ... --parameter NAME MIN MAX STEP`) or a
LEAN `Optimizer.Launcher` style JSON file (`--optimizer-config`). Results go to `optimizations/<timestamp>/` with one
folder per backtest, `optimizer-config.json` and `log.txt` in the format of LEAN's optimizer.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Estimate the size of a grid without running it (the runtime estimate uses the latest backtest of the project):

```bash
npx quantlean backtest .
npx quantlean optimize . --estimate --strategy "Grid Search" --target "Sharpe Ratio" --target-direction max --parameter period 10 50 20 --parameter exit-pct 0.2 0.6 0.4
```

Grid search over two parameters with a constraint, two backtests at a time:

<!-- test: expect /Optimal parameters|optimal/i -->
```bash
npx quantlean optimize . --strategy "Grid Search" --target "Sharpe Ratio" --target-direction max --parameter period 10 50 20 --parameter exit-pct 0.2 0.6 0.4 --constraint "Drawdown < 0.5" --max-concurrent-backtests 2 --output ./optimizations/grid --data-provider-historical Local
npx quantlean logs --optimization --project .
```

Euler search configured by a file (`optimizer-config.json`), detached, then follow its log:

```bash
npx quantlean optimize . --optimizer-config optimizer-config.json --output ./optimizations/euler --detach
npx quantlean logs --optimization --project . --follow
```

Without `--strategy` or `--optimizer-config` the command opens an interactive wizard (not shown here).

## CLI reference used

- `quantlean optimize PROJECT --strategy "Grid Search"|"Euler Search" --target TEXT --target-direction min|max --parameter NAME MIN MAX STEP [--constraint "STATISTIC OPERATOR VALUE"] [--max-concurrent-backtests N] [--estimate] [--output DIRECTORY] [-d|--detach] [--data-provider-historical Local]`
- `quantlean optimize PROJECT --optimizer-config FILE`
- `quantlean logs --optimization --project PROJECT [--follow]`
