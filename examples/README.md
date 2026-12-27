# quantlean examples

Self-contained projects showing every feature of the CLI and the strategy API. Each folder is a workspace of its own:
`package.json` depends on the package (`"quantlean": "file:../.."` here; `"quantlean": "^0.1.0"` in your own project),
`README.md` explains what it shows and how to run it, `main.ts` is the strategy, `config.json` the project description and
parameters, `tsconfig.json` the type checking against `quantlean/types/globals`.

Every README is executable documentation: `tests/examples/examples.test.mjs` copies each example, runs the ```bash blocks of
its README in order and checks the `<!-- test: expect /regex/ -->` assertions above them; blocks marked `<!-- test: network -->`
only run with `QC_EXAMPLES_NETWORK=1`, `<!-- test: skip -->` blocks never (they need an exchange account or a debugger).
A second test checks that every command and option of `quantlean --help` appears in at least one README, so the examples
are a complete reference of the command line.

Prefixes: `backtest-*` run on historical data, `paper-*` run the live code path against LEAN's paper brokerage with data
from a module (replay or HTTP adapters), `live-*` run JavaScript brokerages (a simulated exchange and a REST template).

## Getting started

```bash
cd examples/backtest-basic
npm install
npx quantlean init --language typescript
npx quantlean backtest .
```

## Examples

| Example | Shows | CLI |
|---|---|---|
| [backtest-basic/](backtest-basic/) | buy and hold on the sample data, the everyday commands | `init`, `backtest` (`--backtest-name`, `--output`, `--data-provider-historical`, `--lean-config`, `--verbose`), `logs --backtest --project`, `create-project`, `delete-project`, `config list/get/set/unset`, `--version`, `--help` |
| [backtest-indicators/](backtest-indicators/) | indicator helpers, warm-up, indicator events, charts | `backtest --verbose` (step lines), `backtest -d`, `logs -f` |
| [backtest-parameters/](backtest-parameters/) | `getParameter`, `config.json` parameters | `backtest --parameter NAME VALUE` |
| [backtest-optimize/](backtest-optimize/) | grid and Euler search, constraints, estimates | `optimize` (all options), `logs --optimization` |
| [backtest-scheduled-events/](backtest-scheduled-events/) | date/time rules, `onEndOfDay` | `backtest` |
| [backtest-orders/](backtest-orders/) | every order type, tickets, order events, brokerage model | `backtest --debug inspector` |
| [backtest-consolidators/](backtest-consolidators/) | `consolidate()`, LEAN consolidators, a `JsConsolidator` in TypeScript | `backtest` |
| [backtest-history-warmup/](backtest-history-warmup/) | `history()`, `setWarmUp`, rolling windows | `backtest` |
| [backtest-framework/](backtest-framework/) | Algorithm Framework models, a custom `AlphaModel` | `backtest` |
| [backtest-object-store/](backtest-object-store/) | `objectStore` in the strategy and from the CLI | `object-store set/get/list/properties/delete` |
| [backtest-universe-selection/](backtest-universe-selection/) | coarse universe selection on generated data with coarse files | `data generate` (equity options: `--symbol-count`, `--include-coarse`, `--data-density`, corporate event percentages) |
| [backtest-crypto/](backtest-crypto/) | account currency, cash account, Binance brokerage model | `data generate --security-type Crypto --quote-trade-ratio` |
| [backtest-forex/](backtest-forex/) | quote bars, leverage, shorts, Oanda model | `data generate --security-type Forex` |
| [backtest-futures/](backtest-futures/) | future chains, filters, front contract | `data generate --security-type Future` |
| [backtest-options/](backtest-options/) | option chains, Greeks, covered call; LEAN option data layout written by a script | `data generate --security-type Option --chain-symbol-count --option-price-engine --volatility-model-resolution` |
| [backtest-custom-dataset/](backtest-custom-dataset/) | CSV/JSON/JSONL/gz/directory imports | `data import` (all options) |
| [backtest-libraries/](backtest-libraries/) | npm packages and local libraries | `library add/remove` (`--version`, `--no-local`) |
| [backtest-multi-file-typescript/](backtest-multi-file-typescript/) | module resolution (extensions, barrels, tsx, json, cjs/esm, `shared/`), `.env`, `config/*.config.ts` | `backtest`, `tsc` |
| [backtest-javascript/](backtest-javascript/) | a plain JavaScript strategy | `backtest ./main.js` |
| [backtest-report/](backtest-report/) | the HTML report | `report` (all options) |
| [backtest-research/](backtest-research/) | QuantBook scripts and the REPL | `research --script --file` |
| [backtest-custom-data/](backtest-custom-data/) | a custom data type (`JsData`) from a CSV | `backtest` |
| [backtest-cached-sentiment-api/](backtest-cached-sentiment-api/) | a paid REST API (one request per date) behind an object-store cache as a custom data type; the same class in paper trading appends the day's row when the API publishes it | `backtest`, `live deploy --data-provider-live replay`, `live stop` |
| [paper-replay/](paper-replay/) | paper trading on replayed bars, every live command | `live deploy` (all options), `live submit-order/update-order/cancel-order/add-security/command/liquidate/stop`, `logs --live`, `report --live-results`, `data download` |
| [paper-yahoo-finance/](paper-yahoo-finance/) | an HTTP data adapter for Yahoo Finance: polling for paper trading, history for downloads | `data download --data-provider-historical`, `live deploy --data-provider-live` |
| [paper-binance-vision/](paper-binance-vision/) | an HTTP data adapter for Binance Vision archives and polled klines | `data download`, `live deploy` |
| [live-sim-brokerage/](live-sim-brokerage/) | a `LeanBrokerage` with static options as flags, testnet mode, reconnects | `live deploy --brokerage NAME --<option>`, `--testnet/--no-testnet`, `live stop`, `live deploy --help` |
| [live-rest-brokerage-template/](live-rest-brokerage-template/) | a REST exchange adapter template (signed requests, polling for fills) | `live deploy --brokerage`, `logs --live --follow` |

## Commands not tied to an example

- `quantlean init [-l|--language typescript]` creates the workspace (`lean.json`, `data/` with the sample data, `storage/`,
  `node_modules/quantlean` for the typings); every example starts with it.
- `quantlean build [--output DIRECTORY] [--source DIRECTORY] [--configuration Release|Debug] [--interpreter] [--skip-publish] [--skip-api] [--verbose]`
  compiles the LEAN fork to WebAssembly with the .NET SDK: AOT for the hot assemblies by default (7–8 minutes, backtests
  1.5–4× faster), `--interpreter` for the 2-minute Mono interpreter build used during development. Package users never
  need it: the npm tarball ships the prebuilt AOT runtime (`runtime/`), built by the CI workflow of the repository
  (`.github/workflows/ci.yml`) before `npm pack`.
- Every command accepts `--lean-config FILE` (a configuration file other than the nearest `lean.json`), `--verbose` and `--help`.

## Writing your own

Copy `backtest-basic`, change `"quantlean": "file:../.."` to the published version, and keep `npx quantlean init` as the first
step in a new folder. The data adapters of `paper-yahoo-finance` and `paper-binance-vision` and the brokerage of
`live-rest-brokerage-template` are meant to be copied into `modules/` of your workspace.
