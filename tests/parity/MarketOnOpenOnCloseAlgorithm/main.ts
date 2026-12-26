// Port of Algorithm.Python/MarketOnOpenOnCloseAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarketOnOpenOnCloseAlgorithm.cs.
import * as py from '../_prelude/py';

export class MarketOnOpenOnCloseAlgorithm extends QCAlgorithm {
  declare __last: any;
  declare __submittedMarketOnCloseToday: any;
  declare equity: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.equity = this.addEquity("SPY", Resolution.Second, undefined, true, undefined, true);
    this.__submittedMarketOnCloseToday = false;
    this.__last = py.datetime(1, 1, 1);
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if (!py.eq(py.dateOf(this.time), py.dateOf(this.__last))) {
      this.__submittedMarketOnCloseToday = false;
      this.marketOnOpenOrder("SPY", 100);
      this.__last = this.time;
    }
    if ((!this.__submittedMarketOnCloseToday && this.equity.exchange.exchangeOpen)) {
      this.__submittedMarketOnCloseToday = true;
      this.marketOnCloseOrder("SPY", -100);
    }
  }

  onOrderEvent(fill: OrderEvent) {
    const order = this.transactions.getOrderById(fill.orderId);
    this.log(py.format("{0} - {1}:: {2}", this.time, order.type, fill));
  }
}
