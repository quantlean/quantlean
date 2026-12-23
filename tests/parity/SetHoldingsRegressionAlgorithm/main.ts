// Port of Algorithm.Python/SetHoldingsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SetHoldingsRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template algorithm simply initializes the date range and cash */
export class SetHoldingsRegressionAlgorithm extends QCAlgorithm {
  asynchronousOrders: any = false;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.addEquity("SPY", Resolution.Minute);
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 0.1, undefined, this.asynchronousOrders);
      this.setHoldings("SPY", 0.2, undefined, this.asynchronousOrders);
      this.setHoldings("SPY", Number(0.3), undefined, this.asynchronousOrders);
      this.setHoldings("SPY", 1, undefined, this.asynchronousOrders);
    }
  }

  onEndOfAlgorithm() {
    for (const ticket of this.transactions.getOrderTickets()) {
      if (!py.eq(ticket.submitRequest.asynchronous, this.asynchronousOrders)) {
        throw Object.assign(new Error("Expected all orders to have the same asynchronous flag as the algorithm."), { name: "AssertionError" });
      }
    }
  }
}
