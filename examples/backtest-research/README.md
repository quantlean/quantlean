# backtest-research

`quantlean research PROJECT` boots the engine and opens a Node REPL where every LEAN type is a global and `qb` is a
`QuantBook`; TypeScript is accepted line by line. With `--script` the project's `research.ts` (or `--file FILE`) runs
instead: its default export is called with the QuantBook. There is no Jupyter server (`--port` and `--no-open` of lean-cli
are ignored).

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /research: \d+ daily bars of SPY/ -->
<!-- test: expect /fifteen-minute bars/ -->
```bash
npx quantlean research . --script
npx quantlean research . --script --file scratch.ts --verbose
```

The REPL (interactive; here fed from standard input):

<!-- test: expect /SPY/ -->
```bash
printf "const spy = qb.addEquity('SPY').symbol\nspy.value\n[...qb.history(spy, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 10)), Resolution.Daily)].length\n" | npx quantlean research .
```

## CLI reference used

- `quantlean research PROJECT [--script] [--file FILE] [--lean-config FILE] [--verbose]`
