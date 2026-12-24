# backtest-futures

Futures on the CME: `addFuture` with a contract filter, the `futureChains` of a slice (expiry, open interest), trading
one contract, the contract multiplier. Minute ES data for a few days comes from `quantlean data generate --security-type
Future` (chains, quotes, trades and open interest files).

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /Successfully generated data for 1 Future symbol/ -->
```bash
npx quantlean data generate --start 20240102 --end 20240105 --tickers ES --security-type Future --market cme --resolution Minute --random-seed 3
```

<!-- test: expect /futures end: equity=/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean data generate --tickers ES --security-type Future --market cme --resolution Minute`
