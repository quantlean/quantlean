<p align="center">
  <img src="./assets/images/logo.png" height="115px" alt="quantlean" />
</p>

<p align="center">
  <strong>QuantConnect's LEAN engine as an npm package</strong><br>
  Strategies in TypeScript, a backtest in a minute, live trading from the same file.<br>
  20 MB, no Docker, no .NET SDK, no Python, no account.
</p>

## Why

LEAN is the open-source engine behind QuantConnect: a decade of equities, options, futures and forex modelling, an algorithm framework, an optimizer, a report. Running it on your own machine has meant Docker Desktop, the engine image, a .NET SDK for anything you want to change and a Python environment to write the strategy in, and then an account: `lean init` checks you in with QuantConnect's servers and asks which paid organization you belong to before it creates a single file. No account, no workspace. The engine you downloaded sits on your disk and will not start.

<details>
<summary>Details</summary>

quantlean is that engine, the C# code, compiled once with the .NET `browser-wasm` runtime and published as an ordinary npm package. The tarball already contains the engine. `npm install -g quantlean` is the whole setup, and `quantlean init` creates the workspace without asking anybody.

The strategy is a TypeScript class. The whole LEAN API is typed: `types/globals.d.ts` is generated from the engine's own assemblies and XML documentation, 6.7 MB of signatures, overloads and doc comments. A misspelled method is underlined in the editor with the right name next to it, before the engine starts, instead of surfacing as an exception twenty minutes into a backtest. That matters twice as much when an AI agent writes the strategy: the hallucinated method fails to compile, the agent reads the real signature, and the correction takes seconds, not a backtest run. Python strategies port line by line; the names are LEAN's, in camelCase.

It is not a port. The only patches swap blocking threads for a step loop so the engine runs inside Node, and all of them are in this repository. 768 of LEAN's own regression algorithms replay in the wasm build against the statistics the C# tests expect; 342 of the 344 Python algorithms ported to TypeScript reproduce the C# reference line by line. The command line follows lean-cli: the same commands, the same project layout, the same result files, so a project folder moves between the two unchanged.
  
</details>

## Install

```bash
npm install -g quantlean
mkdir my-quant && cd my-quant
quantlean init --language typescript
quantlean create-project "My Project"
quantlean backtest "My Project"
```

Node 22.18 or newer on Linux, macOS or Windows. The engine is one WebAssembly bundle, so nothing compiles on your machine. Results land in `My Project/backtests/<timestamp>/` in the files lean-cli produces.

The generated `main.ts`:

```ts
export class MyProject extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 1);
      this.debug('Purchased Stock');
    }
  }
}
```

Every LEAN type is a global: nothing to import. `import { QCAlgorithm } from 'quantlean'` works when you want explicit imports.

Two conventions worth knowing. The engine runs on UTC, whatever the machine's time zone: a `Date` the engine hands out (`this.time`, `bar.endTime`, `order.time`) holds the algorithm's wall clock, and its UTC and local readings agree, so `this.time.getHours() >= 10`, `getDay()`, `toISOString()` and `toString()` all mean the exchange clock; a `Date` crossing into the engine is read the same way, so `new Date(2013, 9, 8, 9, 30)` is 09:30 of the exchange. `new Date()` inside a strategy is the UTC wall clock, as on a QuantConnect node. (Before round 115 the host's zone applied to the local getters: a 09:31 New York bar read 13:31 in Moscow, and a rule such as "trade after 10:00" silently moved with the machine.) A duration is a `TimeSpan` (`TimeSpan.fromMinutes(30)`, `TimeSpan.fromDays(1)`) or a `Resolution` member where LEAN offers that overload; a bare number in its place is refused with a message naming the argument (`timeRules.every(5)`, `history(symbol, 2.5, Resolution.Daily)`), as is a number that is no member of the enumeration a parameter takes (`consolidate(symbol, 15, handler)`). A ticker string stands for a `Symbol` once the security is subscribed, or for a US equity the map files know; any other ticker is LEAN's unknown symbol (an order on it is invalid, its history empty) and the log names it once (`'BTCUSD' is the ticker of no subscribed security ...`); it used to become a US equity and answer with nothing, in silence. Members answer to their Python spelling too (`this.set_holdings`, `Resolution.MINUTE`, `data.bars[symbol]`), so a port from QuantConnect's Python can keep its lines; the typings stay camelCase.

Two more about the objects themselves. A managed object is one JavaScript proxy for as long as it lives, so `===` compares identity, and a `Symbol` is also interned by security and ticker: `bar.symbol === this.spy`, `orderEvent.symbol === this.spy` and `QCSymbol.create('SPY', SecurityType.Equity, Market.USA) === this.spy` are all true, and a `Map` or `Set` keyed by symbols finds them; two other equal objects (a `TradeBar` read twice, two `Insight`s) are two proxies, compare them with `.equals()`. Members resolve on first use, so `Object.keys(data.bars)` is empty and `this.spy in data.bars` is always false: ask the collection, `data.bars.containsKey(this.spy)` or `data.bars.get(this.spy)` (a missing key reads as `null`, never throws). A class field named like a member of `QCAlgorithm` (`private time!: Date`, `private sma!: SimpleMovingAverage`) hides the engine's member from the moment the class is constructed: the loader prints a line on stderr naming the field, rename it.

## Commands

The CLI follows lean-cli. `quantlean --help` lists the commands, `quantlean COMMAND --help` the options of each.

```
backtest        Backtest a project locally using the quantlean engine.
build           Build the quantlean engine runtime (wasm) from the LEAN fork with the local .NET SDK.
config          Configure Lean CLI options.
create-project  Create a new project containing starter code.
data            Generate random data, download historical data or import dataset files into the data folder.
delete-project  Delete a project locally.
init            Scaffold a Lean configuration file and data directory.
library         Manage custom libraries (npm packages) of projects.
live            Live trade projects locally and control running deployments.
logs            Display the most recent backtest/live/optimization logs.
object-store    Interact with the local object store of the workspace (storage/).
optimize        Optimize a project's parameters locally using the quantlean engine.
report          Generate a report of a backtest.
research        Run a research environment (Node REPL with the LEAN API and a QuantBook) for a project.
```

### Options on every command

| Option | Description |
|---|---|
| `--lean-config FILE` | The Lean configuration file to use. Defaults to the nearest `lean.json`, so you can run commands from any folder of the workspace or point them at another one. |
| `--verbose` | Debug logging: a line per step (files read and written, decisions taken). Long-running commands (`backtest`, `optimize`, `live deploy`, `data import`) also print a step line about once a second with the algorithm time, progress, equity and orders, so a long run shows where it is. |
| `--help` | Show the command's help and exit. |
| `--version` | On the root command: show the version and exit. |

### `quantlean init`

Scaffolds the workspace: a `lean.json` configuration file in the current directory and a `data/` folder filled with the sample data shipped in the package (SPY minute and daily bars for 2013-10-07 to 2013-10-11, market hours, symbol properties). No login, no organization.

| Option | Description |
|---|---|
| `-l, --language [typescript]` | The default language for new projects. |

### `quantlean create-project NAME`

Creates a project with starter code: `main.ts` (the strategy), `config.json` (parameters and description), `research.ts`, `tsconfig.json` wired to the LEAN typings, and a VS Code launch configuration for the inspector. If `NAME` is a path with subdirectories they are created.

| Option | Description |
|---|---|
| `-l, --language [typescript]` | The language of the project; defaults to the `default-language` of `quantlean config`. |

### `quantlean delete-project PROJECT`

Deletes a project locally. `PROJECT` is the name or the path of the project.

### `quantlean backtest PROJECT`

Runs a backtest in the quantlean engine. `PROJECT` is the project directory or the file containing the algorithm (`main.ts`, `main.tsx`, `main.mts`, `main.js`, `main.mjs` or `main.cjs`). Data comes from the data folder of `lean.json`. Results (`<algorithm>.json`, `<algorithm>-order-events.json`, `log.txt`, `config`) are written to `PROJECT/backtests/TIMESTAMP` in the format of LEAN. Each backtest runs in its own worker thread with its own engine instance, so a crash in a strategy never takes the CLI down.

| Option | Description |
|---|---|
| `--output DIRECTORY` | Directory to store results in. Defaults to `PROJECT/backtests/TIMESTAMP`. |
| `-d, --detach` | Run the backtest in a detached process and return immediately; follow it with `quantlean logs -f`. |
| `--debug [inspector]` | Start the Node inspector on port 9229 and wait for a debugger before the strategy starts. Breakpoints in `main.ts` work from VS Code with the launch configuration `create-project` writes. |
| `--parameter NAME VALUE` | Override a parameter of the project's `config.json` for this run. Repeatable. |
| `--backtest-name TEXT` | The name of the backtest, shown in the logs and the result files. |
| `--data-provider-historical [Local]` | Update `lean.json` to read historical data from the given provider. Only `Local` exists: there is no cloud data library. |

### `quantlean optimize PROJECT`

Runs a project over a grid of parameter values in parallel engine workers and selects the best run by a statistic, with LEAN's Grid Search and Euler Search. Without options an interactive wizard asks for the configuration; with `--optimizer-config` or `--strategy` the command is non-interactive and never prompts. Results go to `PROJECT/optimizations/TIMESTAMP` in the format of LEAN's optimizer.

| Option | Description |
|---|---|
| `--output DIRECTORY` | Directory to store results in. Defaults to `PROJECT/optimizations/TIMESTAMP`. |
| `-d, --detach` | Run the optimization in a detached process and return immediately. |
| `--optimizer-config FILE` | An optimizer configuration file in the layout of LEAN's `Optimizer.Launcher/config.json`, without the `algorithm-*` properties. |
| `--strategy [Grid Search\|Euler Search]` | The optimization strategy. Makes `--target`, `--target-direction` and `--parameter` required. |
| `--target TEXT` | The statistic to optimize, e.g. `Sharpe Ratio`. |
| `--target-direction [min\|max]` | Whether the target is minimized or maximized. |
| `--parameter NAME MIN MAX STEP` | A parameter to sweep: its name, minimum, maximum and step. Repeatable: `--parameter fast 5 20 1 --parameter slow 20 60 5`. |
| `--constraint TEXT` | A constraint a run must satisfy, as `"<statistic> <operator> <value>"`: `--constraint "Drawdown < 0.25" --constraint "Sharpe Ratio >= 0.5"`. Repeatable. |
| `--estimate` | Do not run the optimization: compute the size of the grid and estimate its runtime from the latest backtest of the project. |
| `--max-concurrent-backtests INTEGER` | How many backtests run at once. Defaults to half of the CPUs. |
| `--data-provider-historical [Local]` | As in `backtest`. |

### `quantlean research PROJECT`

Boots the engine in the current process and opens a Node REPL where every LEAN type is a global and `qb` is a `QuantBook`. TypeScript is accepted line by line; `require` and `import` resolve from the project as in a strategy. There is no notebook server: lean-cli's `--port` and `--no-open` do not apply.

```
quantlean> const spy = qb.addEquity('SPY').symbol
quantlean> for (const bar of qb.history(spy, 10, Resolution.Daily)) console.log(bar.endTime, bar.close)
```

| Option | Description |
|---|---|
| `--script` | Run the project's `research.ts` instead of opening the REPL. A default export that is a function is called, and awaited, with the QuantBook. |
| `--file FILE` | The script to run with `--script`. Defaults to `research.ts` of the project. |

### `quantlean report`

Renders the LEAN Report Creator's layout (key statistics, monthly, annual, cumulative and daily returns, drawdown, returns per trade, asset allocation, rolling beta and Sharpe, margin and exposure, crisis events, parameters) from the result JSON of a backtest into one HTML file with inline SVG charts. Without `--backtest-results` the most recent local backtest of the workspace is used; when the results sit inside a project folder, the project's name and the description from its `config.json` fill the header.

| Option | Description |
|---|---|
| `--backtest-results FILE` | The result JSON of the backtest to report on. |
| `--live-results FILE` | The result JSON of a live deployment, to report on that instead. |
| `--report-destination FILE` | Where the HTML is written. Defaults to `./report.html`. |
| `--css FILE` | A CSS file overriding the report's styles. |
| `--html FILE` | A custom HTML template for the report. |
| `--strategy-name TEXT` | The strategy name, shown in the top-right corner of each page. |
| `--strategy-version TEXT` | The version, shown next to the project name. |
| `--strategy-description TEXT` | The description, shown under "Strategy Description". |
| `--overwrite` | Overwrite the destination, and its PDF with `--pdf`, if they exist. |
| `--pdf` | Also print the HTML to `<destination>.pdf`. Needs Playwright and its Chromium (`npm install playwright`). |

### `quantlean logs`

Shows the most recent backtest, live or optimization log. Without `--project` the most recent run of that kind across all projects of the workspace is shown.

| Option | Description |
|---|---|
| `--backtest` | The most recent backtest log. The default. |
| `--live` | The most recent live log. |
| `--optimization` | The most recent optimization log. |
| `--project PROJECT` | The name or path of the project whose most recent run to show. |
| `-f, --follow` | Keep printing while the run is active, until its pid file disappears or the process exits. The way to watch a detached run. |

### `quantlean config`

User settings stored in `~/.quantlean/config` (`QUANTLEAN_HOME` moves the folder). They apply to every workspace.

| Command | Description |
|---|---|
| `config list` | List the configurable options and their current values. |
| `config get KEY` | Print the value of an option. |
| `config set KEY VALUE` | Set an option, e.g. `config set default-language typescript` or `config set engine-runtime DIR` for a runtime built with `quantlean build --output`. |
| `config unset KEY` | Remove an option. |

### `quantlean library`

Manages the npm packages and local libraries of a project. They are recorded in the project's `package.json` (created when missing) and installed with npm; the strategy imports them like any module.

| Command | Description |
|---|---|
| `library add PROJECT NAME` | Add an npm package (optionally scoped) or a local folder with a `package.json`, `main.ts` or `index.ts`, which becomes a `file:` dependency. |
| `library remove PROJECT NAME` | Remove the package or local library from the project. |

| Option | Description |
|---|---|
| `--version TEXT` | On `add`: the version to install. Defaults to the latest. |
| `--no-local` | Only edit `package.json`; skip `npm install` or uninstall. |

### `quantlean object-store`

The object store is the `storage/` folder of the workspace in the layout of LEAN's `LocalObjectStore`: each key is a file and the key is its relative path. Strategies read and write the same objects through `this.objectStore` (`containsKey`, `read`, `save`).

| Command | Description |
|---|---|
| `object-store set KEY PATH` | Store the content of a file under a key; `-` reads standard input. Parent folders of the key are created. |
| `object-store get KEY` | Print the value, or copy the object into a folder with `--destination-folder DIRECTORY`, keeping the key as the relative path. |
| `object-store list [PATH]` | List the keys, optionally only those starting with `PATH`. |
| `object-store properties KEY` | Size, modification time, file path and a preview of a key. |
| `object-store delete KEY` | Delete a key. |

### `quantlean data`

Fills the data folder of `lean.json`: generated data for experiments, downloads through a data provider module, or imports of your own files. Everything is written by LEAN's `LeanDataWriter` running in the quantlean engine, as LEAN zip files (`data/<type>/<market>/<resolution>/<ticker>/...`), so backtests read it like any other data. Purchasing datasets from the QuantConnect Data Library is not available: the CLI has no cloud account.

#### `quantlean data generate`

LEAN's random data generator (a Brownian motion model) for Equity, Forex, CFD, Future, Crypto and Option data at Tick, Second, Minute, Hour or Daily resolution (options: Minute only). Coarse universe files are generated for equities, so universe selection can be tested on synthetic data.

| Option | Description |
|---|---|
| `--start yyyyMMdd` | The first day of generated data. |
| `--end yyyyMMdd` | The last day. Defaults to today. |
| `--symbol-count INTEGER` | How many symbols to generate. |
| `--tickers TEXT` | A comma-separated list of tickers to use instead of random ones. |
| `--security-type [Equity\|Forex\|Cfd\|Future\|Crypto\|Option]` | The security type. Defaults to `Equity`. |
| `--resolution [Tick\|Second\|Minute\|Hour\|Daily]` | The resolution. Defaults to `Minute`. |
| `--data-density [Dense\|Sparse\|VerySparse]` | At least one data point per resolution step, per 5 steps, or per 50 steps. Defaults to `Dense`. |
| `--include-coarse BOOLEAN` | Whether to write coarse universe data for equities. Defaults to `true`. |
| `--market TEXT` | The market. Defaults to the standard market of the security type. |
| `--quote-trade-ratio FLOAT` | Quotes per trade for Option, Future and Crypto data; above 1 means more quotes than trades. Defaults to 1. |
| `--random-seed INTEGER` | Seed of the generator, for reproducible data. |
| `--ipo-percentage FLOAT` | Probability of an IPO event per equity. Defaults to 5.0. |
| `--rename-percentage FLOAT` | Probability of a rename event per equity. Defaults to 30.0. |
| `--splits-percentage FLOAT` | Probability of a stock split per equity. Defaults to 15.0. |
| `--dividends-percentage FLOAT` | Probability that an equity pays dividends. Defaults to 60.0. |
| `--dividend-every-quarter-percentage FLOAT` | Probability of a dividend every quarter. Defaults to 30.0. |
| `--option-price-engine TEXT` | The pricing engine for option data. Defaults to `BaroneAdesiWhaleyApproximationEngine`. |
| `--volatility-model-resolution [Tick\|Second\|Minute\|Hour\|Daily]` | The period of the volatility model. Defaults to `Daily`. |
| `--chain-symbol-count INTEGER` | The size of each option chain. Defaults to 10. |

#### `quantlean data download`

Downloads historical data through a JavaScript data provider module, the same `getHistory(request)` contract a `LeanBrokerage` implements. Existing files are merged with the new rows unless `--overwrite` is given. The chunks a provider has answered are recorded in `data/.quantlean-download.json`, so a second run over the same range asks it nothing; a failing request is retried with an exponential delay, and past the retries the run goes on with the next chunk and ends with the failures listed.

```bash
quantlean data download --data-provider-historical replay --ticker SPY,AAPL --resolution Minute --security-type Equity --start 20130101 --end 20131231
```

| Option | Description |
|---|---|
| `--data-provider-historical MODULE` | The data provider: a path, or `NAME` for `modules/NAME.data.ts` of the workspace. |
| `--dataset TEXT` | A dataset of the QuantConnect Data Library. Not supported locally; present for lean-cli compatibility. |
| `--data-type TEXT` | `Trade`, `Quote`, `OpenInterest` or a comma-separated list. Defaults to `Trade`. |
| `--resolution [Tick\|Second\|Minute\|Hour\|Daily]` | The resolution to request. |
| `--security-type [Equity\|Forex\|Cfd\|Future\|Crypto\|CryptoFuture\|Option\|Index\|IndexOption\|FutureOption]` | The security type. Defaults to `Equity`. |
| `--market TEXT` | The market of the tickers (`USA`, `Coinbase`, ...). Defaults to the standard market of the security type. |
| `--ticker TEXT` | A comma-separated list of tickers. |
| `--start yyyyMMdd` | The first day to download. |
| `--end yyyyMMdd` | The last day. Defaults to today. |
| `--overwrite` | Replace existing local data instead of merging, and ask the provider again for chunks already downloaded. |
| `--retries INTEGER` | How many times a failing request is retried. Defaults to 3. |
| `--retry-delay MS` | The first delay between retries, doubled every retry. Defaults to 1000. |
| `-y, --yes` | Confirm prompts automatically. |

#### `quantlean data import`

Imports your own dataset files: `.csv`/`.tsv`, `.json`, `.jsonl`/`.ndjson`, `.parquet`, `.xlsx`/`.xlsm`, and `.gz` of the text formats. Files are streamed in batches, so memory is bounded by `--batch-rows`, not by the file size. Columns are recognized by name with case and separators ignored (`time`, `open`, `high`, `low`, `close`, `volume`; `bid_open` to `ask_close` and sizes for quote bars; `price`, `quantity`, `bid`, `ask`, `type` for ticks, which at a bar resolution become bars of one price; `symbol`/`ticker`); times may be ISO 8601, `yyyy-MM-dd HH:mm:ss`, `yyyyMMdd`, Unix seconds or milliseconds. `--file` may name a directory: every supported file in it is imported, the ticker taken from the file name unless the file has a symbol column or `--ticker` is given. Prices are raw, unadjusted, in the quote currency, as LEAN stores them. A time without an offset is a wall clock of `--timezone` (the symbol's data zone by default, New York for US equities); for an intraday file the import checks that the bars fall into the exchange's regular session and, when most do not, names the zone that would put them there (a file exported in Moscow time on a machine in Moscow: `pass --timezone Europe/Moscow`).

```bash
quantlean data import --file spy.csv --ticker SPY --resolution Daily
quantlean data import --file btcusd.parquet --ticker BTCUSD --security-type Crypto --market Coinbase --resolution Minute --timezone UTC
quantlean data import --file klines.json --columns time,open,high,low,close,volume --ticker ETHUSDT --security-type Crypto --market Binance --resolution Hour
quantlean data import --file quotes.csv --ticker EURUSD --security-type Forex --resolution Minute --data-type Quote
```

| Option | Description |
|---|---|
| `--file PATH` | The dataset file, or a directory of such files. |
| `--format [auto\|csv\|json\|jsonl\|parquet\|xlsx]` | The file format. Defaults to the extension, the one before `.gz` for compressed files. |
| `--sheet TEXT` | Excel: the sheet name or 1-based index. Defaults to the first visible sheet. |
| `--ticker TEXT` | The ticker of every row. Defaults to the symbol column, then the file name. |
| `--resolution [Tick\|Second\|Minute\|Hour\|Daily]` | The resolution of the data. |
| `--security-type [Equity\|Forex\|Cfd\|Future\|Crypto\|CryptoFuture\|Option\|Index\|IndexOption\|FutureOption]` | The security type. Defaults to `Equity`. |
| `--market TEXT` | The market. Defaults to the standard market of the security type. |
| `--data-type [Trade\|Quote\|OpenInterest]` | What the rows are. Defaults to what the columns describe. |
| `--columns TEXT` | The roles of the columns of a file without a header, in file order; `_` skips a column. |
| `--map TEXT` | `ROLE=COLUMN` pairs naming columns the file calls differently: `--map "time=Date,close=Adj Close"`. |
| `--timezone TEXT` | Time zone of times without an offset: `data` (default, the data time zone of the symbol: New York for US equities, UTC for forex and crypto), `exchange`, `UTC` or any IANA name. |
| `--time-format TEXT` | A custom time format with the tokens `yyyy MM dd HH mm ss fff`, e.g. `"dd.MM.yyyy HH:mm"`. |
| `--bar-time [start\|end]` | Whether the time column holds the start (default) or the end of each bar. |
| `--price-scale FLOAT` | Multiply every price by this factor, e.g. `0.0001` for data already in LEAN deci-cents. |
| `--delimiter TEXT` | The CSV delimiter. Defaults to detection: comma, semicolon, tab or pipe. |
| `--batch-rows INTEGER` | Rows read per batch and data points per write. Defaults to 50000. |
| `--overwrite` | Replace existing local data instead of merging. |

### `quantlean live`

Live trading on your machine, and the commands that control a running deployment. A brokerage is a TypeScript class extending `LeanBrokerage` (`connect`, `placeOrder`, `cancelOrder`, `updateOrder`, `getCashBalance`, `getAccountHoldings`, `getOpenOrders`); its static options become flags of `live deploy`. Market data comes from the brokerage or from a data provider module. The engine asks the brokerage for orders, balances and holdings from the wasm thread and waits on a SharedArrayBuffer bridge while your code awaits the network, so the brokerage is ordinary async JavaScript.

#### `quantlean live deploy PROJECT`

Starts live trading a project. `--brokerage` is `"Paper Trading"` (LEAN's paper brokerage, which needs `--data-provider-live`) or a JavaScript brokerage: its `brokerageName`, or a module (`modules/NAME.brokerage.ts` in the project or the workspace, or a path). The settings a brokerage declares become flags of this command, resolved flag → environment variable → `lean.json` → prompt. Output (`log.txt`, `config`, the LEAN result files, command and result files) goes to `PROJECT/live/TIMESTAMP`.

| Option | Description |
|---|---|
| `--environment ENVIRONMENT` | The environment of `lean.json` to use. Defaults to `live-paper`. |
| `--output DIRECTORY` | Directory to store results in. Defaults to `PROJECT/live/TIMESTAMP`. |
| `-d, --detach` | Run the deployment in a detached process and return immediately. |
| `--brokerage BROKERAGE` | `Paper Trading`, or a JavaScript brokerage by name or module. |
| `--data-provider-live MODULE` | The live data provider: a path, or `NAME` for `modules/NAME.data.ts` of the project or workspace. Optional when the brokerage provides data. |
| `--data-provider-historical [Local]` | The historical provider for warm-up and `history()` calls. |
| `--live-cash-balance TEXT` | Initial cash as `currency:amount` pairs, e.g. `USD:100000`. |
| `--live-holdings TEXT` | Initial holdings as `symbol:quantity:average_price` triples, e.g. `SPY:10:300`. |
| `--parameter NAME VALUE` | Override a parameter of the project. Repeatable. |
| `--testnet` / `--no-testnet` | Send orders to the sandbox of a brokerage that declares `static testnet = true`, never to its live venue. Also `<SLUG>_TESTNET=true` in the environment or `"<slug>-testnet": true` in `lean.json`; `--no-testnet` overrides them. |
| `--<option>` | Every static option of the chosen brokerage (API key, secret, account id, ...) as a flag; `live deploy --help` lists them. |

#### `quantlean live stop PROJECT`

Stops the deployment: the algorithm runs `onEndOfAlgorithm`, stores its final results and the process exits. The command returns once the deployment has ended, or says that it took the stop but is still finishing after a minute.

#### `quantlean live liquidate PROJECT`

Liquidates the whole portfolio, or one symbol, of the running deployment. The algorithm keeps running.

| Option | Description |
|---|---|
| `--ticker TEXT` | The symbol to liquidate. Defaults to the whole portfolio. |
| `--security-type [...]` | The security type of the symbol. |
| `--market TEXT` | The market of the symbol. |

#### `quantlean live submit-order PROJECT`

Submits an order to the running deployment.

| Option | Description |
|---|---|
| `--ticker TEXT` | The ticker of the symbol. |
| `--security-type [Equity\|Forex\|Cfd\|Future\|Option\|Crypto\|Index\|IndexOption\|FutureOption\|CryptoFuture]` | The security type of the symbol. |
| `--market TEXT` | The market of the symbol. LEAN market names are lower case: `usa`, `oanda`, `binance`. |
| `--order-type [Market\|Limit\|StopMarket\|StopLimit\|MarketOnOpen\|MarketOnClose]` | The order type. |
| `--quantity FLOAT` | Units to buy (positive) or sell (negative). |
| `--limit-price FLOAT` | The limit price, for limit and stop-limit orders. |
| `--stop-price FLOAT` | The stop price, for stop orders. |
| `--tag TEXT` | A tag attached to the order. |

#### `quantlean live update-order PROJECT`

Updates an open order.

| Option | Description |
|---|---|
| `--order-id INTEGER` | The id of the order. |
| `--quantity FLOAT` | The new quantity. |
| `--limit-price FLOAT` | The new limit price. |
| `--stop-price FLOAT` | The new stop price. |
| `--tag TEXT` | The new tag. |

#### `quantlean live cancel-order PROJECT`

Cancels an open order.

| Option | Description |
|---|---|
| `--order-id INTEGER` | The id of the order to cancel. |

#### `quantlean live add-security PROJECT`

Subscribes the running deployment to another security.

| Option | Description |
|---|---|
| `--ticker TEXT` | The ticker to add. |
| `--security-type [...]` | The security type. |
| `--resolution [Tick\|Second\|Minute\|Hour\|Daily]` | The resolution of the subscription. |
| `--market TEXT` | The market, in LEAN's lower-case names. |
| `--fill-data-forward` | Fill data forward. |
| `--leverage FLOAT` | The leverage; `0` for the brokerage default. |
| `--extended-market-hours` | Subscribe to extended market hours. |

#### `quantlean live command PROJECT`

Sends a command to the running deployment.

| Option | Description |
|---|---|
| `--data JSON` | The payload: a LEAN command with `"$type"` (e.g. `{"$type": "QuantConnect.Commands.LiquidateCommand, QuantConnect.Common"}`) or anything the strategy's `onCommand` handles. |

### `quantlean build`

Builds the engine runtime yourself instead of using the one in the package: runs `dotnet publish -c Release` of `lean/Lean.Node` (the LEAN fork at `lean/upstream` with the quantlean patches applied), copies the published AppBundle (`dotnet.js`, the wasm and the assemblies) and the XML documentation into the runtime folder, and regenerates `api-manifest.json` and `types/globals.d.ts` from the published API. Needs the .NET 10 SDK with the `wasm-tools` workload, found through `QUANTLEAN_DOTNET`, `DOTNET_ROOT`, `PATH` or the usual install folders, and a git checkout of this repository.

| Option | Description |
|---|---|
| `--output DIRECTORY` | Where to put the runtime. Defaults to `<package>/runtime`, which the CLI uses automatically; another folder is registered with `quantlean config set engine-runtime DIR`. |
| `--source DIRECTORY` | The checkout holding `lean/Lean.Node` and `lean/upstream`. Defaults to this installation. |
| `--configuration [Release\|Debug]` | The build configuration. Defaults to `Release`. |
| `--skip-publish` | Reuse the existing publish output instead of running `dotnet publish`. |
| `--skip-api` | Do not regenerate `api-manifest.json` and `types/globals.d.ts`. |

## Examples

Every folder in [`examples/`](./examples) is a complete project with a README, and the README is its test: the suite copies the folder, runs the commands in order and checks the output. Together they cover every command and option above.

Backtests on historical data:

- [backtest-basic](./examples/backtest-basic): buy and hold on the sample data; the everyday commands
- [backtest-indicators](./examples/backtest-indicators): indicator helpers, warm-up, indicator events, charts
- [backtest-parameters](./examples/backtest-parameters): `config.json` parameters, `getParameter`, `--parameter` overrides
- [backtest-optimize](./examples/backtest-optimize): grid and Euler search, constraints, estimates
- [backtest-scheduled-events](./examples/backtest-scheduled-events): date and time rules, `onEndOfDay`
- [backtest-orders](./examples/backtest-orders): every order type, tickets, order events, brokerage model
- [backtest-consolidators](./examples/backtest-consolidators): `consolidate()`, LEAN consolidators, a consolidator in TypeScript
- [backtest-history-warmup](./examples/backtest-history-warmup): `history()`, `setWarmUp`, rolling windows
- [backtest-framework](./examples/backtest-framework): Algorithm Framework models, a custom `AlphaModel`
- [backtest-object-store](./examples/backtest-object-store): the object store from the strategy and from the CLI
- [backtest-universe-selection](./examples/backtest-universe-selection): coarse universe selection on generated data
- [backtest-crypto](./examples/backtest-crypto): account currency, cash account, Binance brokerage model
- [backtest-forex](./examples/backtest-forex): quote bars, leverage, shorts, Oanda model
- [backtest-futures](./examples/backtest-futures): future chains, filters, the front contract
- [backtest-options](./examples/backtest-options): option chains, Greeks, a covered call
- [backtest-custom-dataset](./examples/backtest-custom-dataset): CSV, JSON, JSONL, Parquet and Excel imports
- [backtest-custom-data](./examples/backtest-custom-data): a custom data type read from a CSV
- [backtest-libraries](./examples/backtest-libraries): npm packages and local libraries
- [backtest-multi-file-typescript](./examples/backtest-multi-file-typescript): module resolution, `.env`, config hooks
- [backtest-javascript](./examples/backtest-javascript): a plain JavaScript strategy
- [backtest-report](./examples/backtest-report): the HTML report
- [backtest-research](./examples/backtest-research): QuantBook scripts and the REPL

The live code path on LEAN's paper brokerage:

- [paper-replay](./examples/paper-replay): paper trading on replayed bars, every live command
- [paper-yahoo-finance](./examples/paper-yahoo-finance): an HTTP data adapter for Yahoo Finance
- [paper-binance-vision](./examples/paper-binance-vision): an HTTP data adapter for Binance Vision archives

Brokerages written in TypeScript:

- [live-sim-brokerage](./examples/live-sim-brokerage): a brokerage class with options as flags, testnet, reconnects
- [live-rest-brokerage-template](./examples/live-rest-brokerage-template): a REST exchange adapter: signed requests, polling for fills

## License

quantlean is MIT. LEAN is Apache 2.0, © QuantConnect Corporation; the engine bundle in the package is a build of LEAN with the patches listed in this repository. quantlean is an independent project and is not affiliated with QuantConnect.
