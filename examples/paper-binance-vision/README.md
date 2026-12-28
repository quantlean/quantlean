# paper-binance-vision

An exchange data adapter over plain HTTP for Binance: `modules/binance.data.ts` implements a `LeanDataProvider` whose
history comes from the Binance Vision archives (zip files of klines, no API key) and whose live bars come from polling the
public klines endpoint of `data-api.binance.vision` (no websocket). The zip entries are read with `readZipEntries` from
`quantlean/live`.

- `quantlean data download --data-provider-historical binance` writes LEAN crypto files (`data/crypto/binance/hour/btcusdt_trade.zip`, ...)
  from monthly archives, falling back to the daily archives of the current month;
- `quantlean live deploy --data-provider-live binance` pushes every closed minute candle to the paper brokerage.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Download January 2024 hourly klines of two pairs and backtest on them (network):

<!-- test: network -->
<!-- test: expect /Successfully ran/ -->
```bash
npx quantlean data download --data-provider-historical binance --ticker BTCUSDT,ETHUSDT --resolution Hour --security-type Crypto --market binance --start 20240101 --end 20240201 --overwrite --retries 5 --retry-delay 2000 -y
npx quantlean backtest .
```

Paper trade on live minute candles for about a minute (network):

<!-- test: network -->
<!-- test: expect /binance: polling/ -->
```bash
npx quantlean live deploy . --brokerage "Paper Trading" --data-provider-live binance --live-cash-balance USDT:20000 --output ./live/binance --detach --verbose
sleep 75
npx quantlean live stop .
for i in $(seq 1 60); do [ -f live/binance/pid ] || break; sleep 1; done
grep -E "binance:|BTCUSDT C=|fill|End " live/binance/log.txt
```

Note: `api.binance.com` is geo-restricted in some regions (HTTP 451); the Vision mirrors used here serve archives and
market data only, so order execution needs a brokerage module (see `../live-rest-brokerage-template`).

## CLI reference used

- `quantlean data download --data-provider-historical MODULE --ticker A,B --resolution Hour --security-type Crypto --market binance --start yyyyMMdd --end yyyyMMdd --overwrite --retries N --retry-delay MS -y`: the chunks a provider answered are kept in `data/.quantlean-download.json`, so a second run asks nothing unless `--overwrite`; a failing request (Binance Vision answers 429 under load) is retried `--retries` times with an exponential delay from `--retry-delay`
- `quantlean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live MODULE --live-cash-balance USDT:N --output DIRECTORY --detach --verbose`
