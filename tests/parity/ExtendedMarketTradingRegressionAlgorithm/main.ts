// Port of Algorithm.Python/ExtendedMarketTradingRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ExtendedMarketTradingRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ExtendedMarketTradingRegressionAlgorithm extends QCAlgorithm {
  declare _lastAction: any;
  declare spy: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.spy = this.addEquity("SPY", Resolution.Minute, Market.USA, true, 1, true);
    this._lastAction = null;
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if ((this._lastAction != null && py.eq(py.dateOf(this._lastAction), py.dateOf(this.time)))) {
      return;
    }
    const spyBar = py.getItem(data.bars, "SPY");
    if (!py.truthy(this.inMarketHours())) {
      this.limitOrder("SPY", 10, spyBar.low);
      this._lastAction = this.time;
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
    if (py.truthy(this.inMarketHours())) {
      throw Object.assign(new Error("Order processed during market hours."), { name: "AssertionError" });
    }
  }

  inMarketHours() {
    const now = py.timeOfDay(this.time);
    const open = new TimeSpan(9, 30, 0);
    const close = new TimeSpan(16, 0, 0);
    return (open < now && close > now);
  }
}
