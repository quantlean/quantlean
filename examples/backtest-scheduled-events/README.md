# backtest-scheduled-events

Scheduled events with `schedule.on(dateRule, timeRule, callback)`: `dateRules.everyDay(symbol)` / `every(DayOfWeek...)`,
`timeRules.afterMarketOpen` / `beforeMarketClose` / `at(h, m)` / `every(TimeSpan)`, plus the `onEndOfDay` hook. Times follow
the exchange hours of the symbol (data/market-hours/market-hours-database.json).

## Run

```bash
npm install
npx quantlean init --language typescript
```

<!-- test: expect /scheduled events fired: 10/ -->
```bash
npx quantlean backtest .
```

## CLI reference used

- `quantlean backtest PROJECT`
