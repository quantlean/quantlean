// Port of Algorithm.Python/RegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class RegressionAlgorithm extends QCAlgorithm {
  declare __lastTradeTicks: any;
  declare __lastTradeTradeBars: any;
  declare __tradeEvery: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 8); // Set End Date
    this.setCash(10000000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Tick);
    this.addEquity("BAC", Resolution.Minute);
    this.addEquity("AIG", Resolution.Hour);
    this.addEquity("IBM", Resolution.Daily);
    this.__lastTradeTicks = this.startDate;
    this.__lastTradeTradeBars = this.__lastTradeTicks;
    this.__tradeEvery = py.timedelta({ minutes: 1 });
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    let bar: any;
    let symbol: any;
    let holdings: any;
    if (py.sub(this.time, this.__lastTradeTradeBars) < this.__tradeEvery) {
      return;
    }
    this.__lastTradeTradeBars = this.time;
    for (const kvp of py.iter(data.bars)) {
      bar = kvp.value;
      if (bar.isFillForward) {
        continue;
      }
      symbol = kvp.key;
      holdings = py.getItem(this.portfolio, symbol);
      if (!holdings.invested) {
        this.marketOrder(symbol, 10);
      } else {
        this.marketOrder(symbol, -holdings.quantity);
      }
    }
  }
}
