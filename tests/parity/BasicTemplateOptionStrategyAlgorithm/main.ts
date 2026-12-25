// py2ts: manual. Port of Algorithm.Python/BasicTemplateOptionStrategyAlgorithm.py aligned with the C# version that carries the
// expected statistics (Algorithm.CSharp/BasicTemplateOptionStrategyAlgorithm.cs, Languages = { CSharp }): the Python file differs
// from it — no SetWarmup(1 minute) and the straddle is chosen with the expiry sorted ascending instead of descending.
import * as py from '../_prelude/py';

export class BasicTemplateOptionStrategyAlgorithm extends QCAlgorithm {
  declare optionSymbol: any;

  initialize() {
    this.setCash(1000000);
    // Start and end dates for the backtest.
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    // Add assets you'd like to see
    const option = this.addOption("GOOG");
    this.optionSymbol = option.symbol;
    // set our strike/expiry filter for this option chain
    // SetFilter method accepts timedelta objects or integer for days.
    // The following statements yield the same filtering criteria
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
    // Adding this to reproduce GH issue #2314 (C# version)
    this.setWarmup(TimeSpan.fromMinutes(1));
    // use the underlying equity as the benchmark
    this.setBenchmark("GOOG");
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      for (const kvp of py.iter(slice.optionChains)) {
        const chain = kvp.value;
        // OrderBy(|underlying - strike|).ThenByDescending(expiry): the distance is the primary key, the expiry only breaks ties
        // (the Python file sorts by distance and then re-sorts by expiry, which makes the expiry the primary key — a different contract)
        const contracts = py.sorted(chain, (x: any) => [py.abs((chain.underlying.price - x.strike)), -x.expiry.getTime()]);
        if (py.len(contracts) === 0) {
          continue;
        }
        const atmStraddle = contracts[0];
        if (atmStraddle !== null) {
          this.sell(OptionStrategies.straddle(this.optionSymbol, atmStraddle.strike, atmStraddle.expiry), 2);
        }
      }
    } else {
      this.liquidate();
    }
    for (const kpv of py.iter(slice.bars)) {
      this.log(`---> OnData: ${py.str(this.time)}, ${kpv.key.value}, ${kpv.value.close.toFixed(2)}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
