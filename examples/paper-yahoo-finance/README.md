# paper-yahoo-finance

An exchange data adapter over plain HTTP: `modules/yahoo.data.ts` reads the Yahoo Finance chart API (JSON, no websocket,
no API key) and implements both halves of a `LeanDataProvider`:

- **live**: polls the chart of each subscribed symbol every 15 seconds and pushes the new minute bars, for paper trading
  with LEAN's `PaperBrokerage`;
- **history** (`getHistory`): answers `quantlean data download` requests with the same endpoint, so backtests can run on
  Yahoo daily/hourly/minute bars written to the data folder in LEAN format.

Symbols: equities/ETFs by ticker (`SPY`), crypto `BTCUSD` → `BTC-USD`, forex `EURUSD` → `EURUSD=X`. Yahoo keeps minute
bars for about 30 days (7 days per request), hourly bars for two years and daily bars for the whole listing. The data is
delayed and meant for paper trading and research, not for execution.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Download daily bars of January 2024 into the data folder and backtest on them (needs the network):

<!-- test: network -->
<!-- test: expect /Successfully downloaded|data points|Successfully ran/ -->
```bash
npx quantlean data download --data-provider-historical yahoo --ticker SPY,AAPL --resolution Daily --security-type Equity --market usa --start 20240102 --end 20240201 --data-type Trade -y
npx quantlean backtest .
```

Paper trade on live minute bars for about a minute, detached, then stop it. Outside US market hours the first poll
delivers the last bar of the previous session, so the strategy still sees data:

<!-- test: network -->
<!-- test: expect /yahoo: polling every/ -->
```bash
YAHOO_POLL_MS=10000 npx quantlean live deploy . --brokerage "Paper Trading" --data-provider-live yahoo --live-cash-balance USD:100000 --output ./live/yahoo --detach --verbose
sleep 45
npx quantlean live stop .
for i in $(seq 1 60); do [ -f live/yahoo/pid ] || break; sleep 1; done
grep -E "yahoo:|SPY O=|fill|End " live/yahoo/log.txt
```

`--dataset NAME` of lean-cli (the QuantConnect Data Library) is not available locally; data comes from provider modules
like this one.

## CLI reference used

- `quantlean data download --data-provider-historical MODULE --ticker A,B --resolution R --security-type TYPE --market M --start yyyyMMdd --end yyyyMMdd --data-type Trade -y`
- `quantlean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live MODULE --live-cash-balance USD:N --output DIRECTORY --detach --verbose`
- `quantlean data download --dataset NAME` (not supported locally)
