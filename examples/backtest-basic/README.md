# backtest-basic

The smallest complete quantlean project: a TypeScript strategy that buys SPY and holds it, run on the sample data that
`quantlean init` ships (SPY minute and daily bars for 2013-10-07 .. 2013-10-11). The README walks through the everyday
commands: workspace setup, running a backtest, reading logs, projects and the CLI configuration.

## Files

| File | Purpose |
|---|---|
| `main.ts` | the strategy: a class extending `QCAlgorithm` (the LEAN API is global, no imports) |
| `config.json` | project description and parameters (the `parameters` map is read with `getParameter`) |
| `package.json` | depends on `quantlean` (`file:../..` here; `^0.1.0` in your own project) so `npx quantlean` works |
| `tsconfig.json` | type checking against `quantlean/types/globals` (the full LEAN API typings) |

## Run

Install the package and create the workspace (`lean.json`, `data/` with the sample data, `storage/`):

```bash
npm install
npx quantlean init --language typescript
```

Run the backtest of this folder (PROJECT is the project directory or its entry file):

<!-- test: expect /Purchased SPY at/ -->
<!-- test: expect /STATISTICS:: Total Orders\s+1/ -->
```bash
npx quantlean backtest .
```

The results (`<Algorithm>.json`, `<Algorithm>-order-events.json`, `log.txt`, `config`) are stored in `backtests/<timestamp>/`
in the format of LEAN. The entry file works as PROJECT too, and `--backtest-name`/`--output` name the run and its folder:

<!-- test: expect /Successfully ran/ -->
<!-- test: expect /Final equity/ -->
```bash
npx quantlean backtest ./main.ts --backtest-name "first run" --output ./backtests/first-run --data-provider-historical Local
cat ./backtests/first-run/*-log.txt
```

`this.debug()` lines are echoed to the terminal while the backtest runs; `this.log()` lines are only written to the
algorithm log (`<algorithm>-log.txt` in the output folder). The engine log of the most recent backtest (of the workspace,
or of one project with `--project`) is shown by `quantlean logs`:

<!-- test: expect /Algorithm Id|completed in/ -->
```bash
npx quantlean logs --backtest --project .
```

Projects, configuration and help:

<!-- test: expect /Successfully created TypeScript project/ -->
```bash
npx quantlean --version
npx quantlean create-project Scratch --language typescript --lean-config ./lean.json
npx quantlean backtest Scratch --verbose
npx quantlean delete-project Scratch --lean-config ./lean.json
npx quantlean config list
npx quantlean config set default-language typescript
npx quantlean config get default-language
npx quantlean config unset default-language
npx quantlean backtest --help
```

`quantlean config` stores user settings in `~/.quantlean/config` (`QUANTLEAN_HOME` moves the folder); `--lean-config FILE` points
any command at a configuration file other than the nearest `lean.json`.

## CLI reference used

- `quantlean init --language typescript`
- `quantlean backtest PROJECT [--backtest-name TEXT] [--output DIRECTORY] [--data-provider-historical Local] [--lean-config FILE] [--verbose]`
- `quantlean logs --backtest --project PROJECT`
- `quantlean create-project NAME --language typescript`, `quantlean delete-project PROJECT`
- `quantlean config list|get|set|unset`
- `quantlean --version`, `quantlean --help`, `quantlean COMMAND --help`
