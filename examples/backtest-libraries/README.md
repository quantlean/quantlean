# backtest-libraries

`qc-lean library add PROJECT NAME` adds an npm package (optionally `--version`) or a local folder (a `file:` dependency) to
the project's `package.json` and installs it; the strategy imports it like any module. `--no-local` only edits
`package.json` (no `npm install`, e.g. when the install happens elsewhere). `qc-lean library remove` undoes it.

## Run

```bash
npm install
npx qc-lean init --language typescript
```

<!-- test: expect /Successfully added ms/ -->
```bash
npx qc-lean library add . ms --version 2.1.3
npx qc-lean library add . ./lib/trading-utils
```

<!-- test: expect /libraries end: \d+ moves/ -->
```bash
npx qc-lean backtest .
```

<!-- test: expect /Successfully removed/ -->
```bash
npx qc-lean library add . lodash --no-local
npx qc-lean library remove . lodash --no-local
npx qc-lean library remove . ms --verbose
```

## CLI reference used

- `qc-lean library add PROJECT NAME [--version TEXT] [--no-local] [--verbose]`
- `qc-lean library remove PROJECT NAME [--no-local] [--verbose]`
