// Port of Algorithm.Python/BasicTemplateOptionsDailyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionsDailyAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionsDailyAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "AAPL";
  declare optionExpired: any;
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 15);
    this.setEndDate(2016, 2, 1);
    this.setCash(100000);
    this.optionExpired = false;
    const equity = this.addEquity(this.underlyingTicker, Resolution.Daily);
    const option = this.addOption(this.underlyingTicker, Resolution.Daily);
    this.optionSymbol = option.symbol;
    // set our strike/expiry filter for this option chain
    option.setFilter((u: any) => u.callsOnly().expiration(0, 60));
    // use the underlying equity as the benchmark
    this.setBenchmark(equity.symbol);
  }

  onData(slice: Slice) {
    if (this.portfolio.invested) {
      return;
    }
    const chain = py.get(slice.optionChains, this.optionSymbol);
    if (!chain) {
      return;
    }
    // Grab us the contract nearest expiry
    const contracts = py.sorted(chain, (x: any) => x.expiry);
    // if found, trade it
    if (py.len(contracts) === 0) {
      return;
    }
    const symbol = contracts[0].symbol;
    this.marketOrder(symbol, 1);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
    // Check for our expected OTM option expiry
    if (py.contains(orderEvent.message, "OTM")) {
      if ((py.month(orderEvent.utcTime) !== 1 && py.day(orderEvent.utcTime) !== 16 && py.hour(orderEvent.utcTime) !== 5)) {
        throw Object.assign(new Error(`Expiry event was not at the correct time, ${py.str(orderEvent.utcTime)}`), { name: "AssertionError" });
      }
      this.optionExpired = true;
    }
  }

  onEndOfAlgorithm() {
    if (!this.optionExpired) {
      throw Object.assign(new Error("Algorithm did not process the option expiration like expected"), { name: "AssertionError" });
    }
  }
}
