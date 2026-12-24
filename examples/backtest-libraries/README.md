# backtest-libraries

`quantlean library add PROJECT NAME` adds an npm package (optionally `--version`) or a local folder (a `file:` dependency) to
the project's `package.json` and installs it; the strategy imports it like any module. `--no-local` only edits
`package.json` (no `npm install`, e.g. when the install happens elsewhere). `quantlean library remove` undoes it.

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /Successfully added ms/ -->
```bash
npx quantlean library add . ms --version 2.1.3
npx quantlean library add . ./lib/trading-utils
```

<!-- test: expect /libraries end: \d+ moves/ -->
```bash
npx quantlean backtest .
```

<!-- test: expect /Successfully removed/ -->
```bash
npx quantlean library add . lodash --no-local
npx quantlean library remove . lodash --no-local
npx quantlean library remove . ms --verbose
```

## CLI reference used

- `quantlean library add PROJECT NAME [--version TEXT] [--no-local] [--verbose]`
- `quantlean library remove PROJECT NAME [--no-local] [--verbose]`
