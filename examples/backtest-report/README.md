# backtest-report

`quantlean report` renders the LEAN Report Creator layout (key statistics, returns, drawdown, trades, exposure, crisis
events, parameters) from the result JSON of a backtest into a single HTML file with inline SVG charts. Without
`--backtest-results` the most recent backtest of the workspace is used.

## Run

```bash
npm install
npx quantlean init --language typescript
npx quantlean backtest . --backtest-name "report source"
```

The report of the latest backtest, then the same with every option. The result file of a run is
`backtests/<timestamp>/<algorithm id>.json`, the algorithm id being the project name in lower case without punctuation
(`backtestreport` here):

<!-- test: expect /Successfully generated report|report.*html/i -->
```bash
npx quantlean report
npx quantlean report --backtest-results "$(ls -d backtests/*/ | tail -1)backtestreport.json" --report-destination report/report.html --strategy-name "Reported EMA cross" --strategy-version "1.0" --strategy-description "Fast/slow EMA crossover on SPY minute bars" --css report/extra.css --overwrite --verbose
ls -la report/
```

`--html FILE` replaces the built-in template with your own (same placeholders as LEAN's `template.html`); `--pdf` also
prints the HTML to `<destination>.pdf` (needs `npm install playwright` and its Chromium); `--live-results FILE` adds the
results of a live deployment next to the backtest (see `../paper-replay`):

<!-- test: skip -->
```bash
npx quantlean report --backtest-results "$(ls -d backtests/*/ | tail -1)backtestreport.json" --report-destination report/custom.html --html my-template.html --pdf --overwrite
```

## CLI reference used

- `quantlean report [--backtest-results FILE] [--live-results FILE] [--report-destination FILE] [--css FILE] [--html FILE] [--strategy-name TEXT] [--strategy-version TEXT] [--strategy-description TEXT] [--overwrite] [--pdf] [--lean-config FILE] [--verbose]`
