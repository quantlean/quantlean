# backtest-javascript

The same engine runs plain JavaScript strategies: `main.js` with a class extending the global `QCAlgorithm`. The entry
file of a project is `main.ts`, `main.tsx`, `main.mts`, `main.js`, `main.mjs` or `main.cjs`, and a file path can be given
directly to `qc-lean backtest`.

## Run

```bash
npm install
npx qc-lean init --language typescript
```

<!-- test: expect /javascript end: equity=/ -->
```bash
npx qc-lean backtest .
npx qc-lean backtest ./main.js --backtest-name "by file"
```

## CLI reference used

- `qc-lean backtest PROJECT` where PROJECT is a directory or the entry file
