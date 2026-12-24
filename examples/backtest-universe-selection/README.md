# backtest-universe-selection

Coarse fundamental universe selection (`addUniverse(coarse => symbols)`, `onSecuritiesChanged`) on random equity data
generated with `quantlean data generate --include-coarse`, which writes daily bars, map/factor files and the coarse universe
files (`data/equity/usa/fundamental/coarse/<date>.csv`) for a set of random tickers.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Generate a month of daily data for 8 random tickers with coarse universe files. The corporate event percentages are set to
zero so that the tickers are stable; `--random-seed` makes the data reproducible:

<!-- test: expect /Successfully generated data for 8 Equity symbol\(s\) .* with coarse universe files/ -->
```bash
npx quantlean data generate --start 20240102 --end 20240131 --symbol-count 8 --security-type Equity --resolution Daily --data-density Dense --include-coarse true --random-seed 11 --ipo-percentage 0 --rename-percentage 0 --splits-percentage 0 --dividends-percentage 0 --dividend-every-quarter-percentage 0
ls data/equity/usa/daily
ls data/equity/usa/fundamental/coarse
```

<!-- test: expect /universe: \+/ -->
<!-- test: expect /held [\d.]+ of holdings at the end, [1-9]\d* orders/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean data generate --start yyyyMMdd --end yyyyMMdd --symbol-count N --security-type Equity --resolution Daily --data-density Dense|Sparse|VerySparse --include-coarse true|false --random-seed N --ipo-percentage F --rename-percentage F --splits-percentage F --dividends-percentage F --dividend-every-quarter-percentage F`
