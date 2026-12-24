// Port of Algorithm.Python/AddRemoveSecurityRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddRemoveSecurityRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddRemoveSecurityRegressionAlgorithm extends QCAlgorithm {
  declare _lastAction: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY");
    this._lastAction = null;
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if ((this._lastAction != null && py.eq(py.dateOf(this._lastAction), py.dateOf(this.time)))) {
      return;
    }
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 0.5);
      this._lastAction = this.time;
    }
    if (py.weekday(this.time) === 1) {
      this.addEquity("AIG");
      this.addEquity("BAC");
      this._lastAction = this.time;
    }
    if (py.weekday(this.time) === 2) {
      this.setHoldings("AIG", 0.25);
      this.setHoldings("BAC", 0.25);
      this._lastAction = this.time;
    }
    if (py.weekday(this.time) === 3) {
      this.removeSecurity("AIG");
      this.removeSecurity("BAC");
      this._lastAction = this.time;
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Submitted) {
      this.debug(py.format("{0}: Submitted: {1}", this.time, this.transactions.getOrderById(orderEvent.orderId)));
    }
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(py.format("{0}: Filled: {1}", this.time, this.transactions.getOrderById(orderEvent.orderId)));
    }
  }
}
