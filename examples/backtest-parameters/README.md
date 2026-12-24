# backtest-parameters

Parameters live in the `parameters` map of `config.json` and are read with `getParameter` (string, or typed with a default).
`quantlean backtest --parameter NAME VALUE` overrides them for one run and can be repeated; the values used are written to
the `config` file of the run.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /parameters: period=30 exit-pct=0.2 label=config/ -->
```bash
npx quantlean backtest .
```

<!-- test: expect /parameters: period=12 exit-pct=0.5 label=config/ -->
```bash
npx quantlean backtest . --parameter period 12 --parameter exit-pct 0.5 --backtest-name "period 12"
```

## CLI reference used

- `quantlean backtest PROJECT --parameter NAME VALUE [--parameter NAME VALUE ...]`
