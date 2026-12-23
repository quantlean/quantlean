// Port of Algorithm.Python/BasicTemplateDailyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateDailyAlgorithm.cs.

/** Basic template algorithm simply initializes the date range and cash */
export class BasicTemplateDailyAlgorithm extends QCAlgorithm {
  /** initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 17); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Daily);
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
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
