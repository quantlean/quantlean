# backtest-options

Equity options: `addOption` with a strike/expiration filter, the `optionChains` of a slice (right, strike, expiry, bid/ask,
Greeks, implied volatility, open interest), an option pricing model, a covered call, `onAssignmentOrderEvent`.

The data is synthetic: `scripts/make-option-data.mjs` writes four days of SPY minute bars, ten contracts (five strikes, calls
and puts) with minute quotes/trades and open interest, and the daily option universe files, all in LEAN's file layout, so
the script doubles as documentation of that layout. (`qc-lean data generate --security-type Option` produces the chain and
open interest but needs weeks of underlying history before its pricing model emits contract prices.)

## Run

```bash
npm install
npx qc-lean init --language typescript
```

<!-- test: expect /option data written for 4 days/ -->
```bash
node scripts/make-option-data.mjs
```

<!-- test: expect /options end: equity=/ -->
```bash
npx qc-lean backtest .
```

Random option data with the LEAN generator (slow: every contract is priced tick by tick, so keep the chain small):

<!-- test: skip -->
```bash
npx qc-lean data generate --start 20240102 --end 20240229 --tickers SPY --security-type Option --market usa --resolution Hour --chain-symbol-count 2 --option-price-engine BaroneAdesiWhaleyApproximationEngine --volatility-model-resolution Daily --random-seed 7
```

## CLI reference used

- `qc-lean backtest PROJECT`
- `qc-lean data generate --tickers SPY --security-type Option --market usa --resolution Hour --chain-symbol-count N --option-price-engine ENGINE --volatility-model-resolution RESOLUTION`
