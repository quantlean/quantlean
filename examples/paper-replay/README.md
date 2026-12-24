# paper-replay

Paper trading is live trading against LEAN's `PaperBrokerage`: real-time data, simulated fills, no exchange account. Here
the "real-time" data is a replay of historical minute bars (`modules/replay.data.ts`, a `LeanDataProvider` with a manual
clock), which makes every live command of the CLI reproducible offline. The strategy places no orders of its own; the
commands below drive it and its log shows the effects.

A deployment writes `live/<timestamp>/` (or `--output`): `log.txt`, the LEAN result files, `pid` while running,
`command-<id>.json`/`result-<id>.json` for each CLI command.

## Run

```bash
npm install
npx qc-lean init --language typescript
```

The same strategy as a backtest first:

```bash
npx qc-lean backtest .
```

Deploy detached with the paper brokerage, the replay data provider, an initial cash balance and position, a parameter
override and the `live-paper` environment of `lean.json`; `REPLAY_HOLD=1` keeps the deployment alive after the last bar
so commands can be sent to it (the replay of two days takes a minute or two):

<!-- test: expect /Successfully started live trading/ -->
```bash
REPLAY_HOLD=1 REPLAY_END=2013-10-08T00:00:00Z npx qc-lean live deploy . --brokerage "Paper Trading" --data-provider-live replay --environment live-paper --live-cash-balance USD:100000 --live-holdings SPY:10:150 --parameter lot 25 --data-provider-historical Local --output ./live/demo --detach --verbose
for i in $(seq 1 180); do grep -q "replay: pushed" live/demo/log.txt 2>/dev/null && break; sleep 2; done
grep "replay: pushed" live/demo/log.txt
```

Orders from the command line: a market order (order 1), a limit order far from the market that stays open (order 2),
then its update and cancellation:

<!-- test: expect /Successfully executed OrderCommand/ -->
<!-- test: expect /Successfully executed UpdateOrderCommand/ -->
<!-- test: expect /Successfully executed CancelOrderCommand/ -->
```bash
npx qc-lean live submit-order . --ticker SPY --security-type Equity --market usa --order-type Market --quantity 5 --tag "cli market"
npx qc-lean live submit-order . --ticker SPY --security-type Equity --market usa --order-type Limit --quantity 5 --limit-price 100 --tag "cli limit"
npx qc-lean live submit-order . --ticker SPY --security-type Equity --market usa --order-type StopMarket --quantity -5 --stop-price 100 --tag "cli stop"
npx qc-lean live submit-order . --ticker SPY --security-type Equity --market usa --order-type StopLimit --quantity -5 --stop-price 100 --limit-price 99 --tag "cli stop limit"
npx qc-lean live update-order . --order-id 2 --quantity 6 --limit-price 101 --tag "cli limit (updated)"
npx qc-lean live cancel-order . --order-id 2
npx qc-lean live cancel-order . --order-id 3
npx qc-lean live cancel-order . --order-id 4
```

Subscribe to another security, send a custom command the strategy handles in `onCommand`, a LEAN command by its JSON,
liquidate one ticker and then everything:

<!-- test: expect /Successfully executed AddSecurityCommand/ -->
<!-- test: expect /Successfully executed (the command|CallbackCommand|.*Command)/ -->
<!-- test: expect /Successfully executed LiquidateCommand/ -->
```bash
npx qc-lean live add-security . --ticker AAPL --security-type Equity --resolution Minute --market usa --fill-data-forward --leverage 2 --extended-market-hours
npx qc-lean live command . --data '{"action":"status"}'
npx qc-lean live command . --data '{"$type":"QuantConnect.Commands.AlgorithmStatusCommand, QuantConnect.Common"}'
npx qc-lean live liquidate . --ticker SPY --security-type Equity --market usa
npx qc-lean live liquidate .
```

Logs of the running deployment, then stop it (the algorithm runs `onEndOfAlgorithm` and stores its final results):

<!-- test: expect /Successfully executed QuitCommand/ -->
<!-- test: expect /End 2013-10-08.*orders=/ -->
```bash
npx qc-lean logs --live --project .
npx qc-lean live stop .
for i in $(seq 1 60); do [ -f live/demo/pid ] || break; sleep 1; done
grep -E "OrderEvent|Command status|SecuritiesChanged|End " live/demo/log.txt
```

The live results next to the backtest in a report (`<algorithm id>.json` of the deployment folder, `paperreplay` here):

```bash
npx qc-lean report --backtest-results "$(ls -d backtests/*/ | tail -1)paperreplay.json" --live-results live/demo/paperreplay.json --report-destination report.html --overwrite
```

The replay provider also answers `qc-lean data download` requests (`getHistory`) from another LEAN data folder:

```bash
REPLAY_SOURCE=./data npx qc-lean data download --data-provider-historical replay --data-type Trade,Quote --resolution Minute --security-type Equity --market usa --ticker SPY --start 20131007 --end 20131011 --overwrite -y
```

## CLI reference used

- `qc-lean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live MODULE [--environment NAME] [--output DIRECTORY] [-d|--detach] [--live-cash-balance CUR:AMOUNT,...] [--live-holdings SYMBOL:QTY:PRICE,...] [--parameter NAME VALUE] [--data-provider-historical Local] [--lean-config FILE] [--verbose]`
- `qc-lean live submit-order PROJECT --ticker T --security-type TYPE --market M --order-type Market|Limit|StopMarket|StopLimit|MarketOnOpen|MarketOnClose --quantity Q [--limit-price P] [--stop-price P] [--tag TEXT]`
- `qc-lean live update-order PROJECT --order-id N [--quantity Q] [--limit-price P] [--stop-price P] [--tag TEXT]`
- `qc-lean live cancel-order PROJECT --order-id N`
- `qc-lean live add-security PROJECT --ticker T --security-type TYPE --resolution R --market M [--fill-data-forward] [--leverage F] [--extended-market-hours]`
- `qc-lean live command PROJECT --data JSON`
- `qc-lean live liquidate PROJECT [--ticker T --security-type TYPE --market M]`
- `qc-lean live stop PROJECT`
- `qc-lean logs --live --project PROJECT [-f]`
- `qc-lean report --live-results FILE`
- `qc-lean data download --data-provider-historical MODULE --data-type Trade,Quote --resolution R --security-type TYPE --market M --ticker A,B --start yyyyMMdd --end yyyyMMdd [--overwrite] [-y|--yes]`
