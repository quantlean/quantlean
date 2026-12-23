// Port of Algorithm.Python/NamedArgumentsRegression.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NamedArgumentsRegression.cs.
import * as py from '../_prelude/py';

/** Regression algorithm that makes use of PythonNet kwargs */
export class NamedArgumentsRegression extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // Use named args for setting up our algorithm
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 17); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Check our values
    if ((py.year(this.startDate) !== 2013 || py.month(this.startDate) !== 10 || py.day(this.startDate) !== 8)) {
      throw Object.assign(new Error(`Start date was incorrect! Expected 10/8/2013 Received ${py.str(this.startDate)}`), { name: "AssertionError" });
    }
    if ((py.year(this.endDate) !== 2013 || py.month(this.endDate) !== 10 || py.day(this.endDate) !== 17)) {
      throw Object.assign(new Error(`End date was incorrect! Expected 10/17/2013 Received ${py.str(this.endDate)}`), { name: "AssertionError" });
    }
    if (this.portfolio.cash !== 100000) {
      throw Object.assign(new Error(`Portfolio cash was incorrect! Expected 100000 Received ${this.portfolio.cash}`), { name: "AssertionError" });
    }
    // Use named args for addition of this security to our algorithm
    const symbol = this.addEquity("SPY", Resolution.Daily).symbol;
    // Check our subscriptions for the symbol and check its resolution
    for (const config of this.subscriptionManager.subscriptionDataConfigService.getSubscriptionDataConfigs(symbol)) {
      if (config.resolution !== Resolution.Daily) {
        throw Object.assign(new Error(`Resolution was not correct on security`), { name: "AssertionError" });
      }
    }
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
      this.debug("Purchased Stock");
    }
  }
}
