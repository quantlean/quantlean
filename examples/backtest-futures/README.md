# backtest-futures

Futures on the CME: `addFuture` with a contract filter, the `futureChains` of a slice (expiry, open interest), trading
one contract, the contract multiplier. Minute ES data for a few days comes from `qc-lean data generate --security-type
Future` (chains, quotes, trades and open interest files).

## Run

```bash
npm install
npx qc-lean init --language typescript
```

<!-- test: expect /Successfully generated data for 1 Future symbol/ -->
```bash
npx qc-lean data generate --start 20240102 --end 20240105 --tickers ES --security-type Future --market cme --resolution Minute --random-seed 3
```

<!-- test: expect /futures end: equity=/ -->
```bash
npx qc-lean backtest .
```

## CLI reference used

- `qc-lean data generate --tickers ES --security-type Future --market cme --resolution Minute`
