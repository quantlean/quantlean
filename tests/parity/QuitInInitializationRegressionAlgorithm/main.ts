// Port of Algorithm.Python/QuitInInitializationRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/QuitInInitializationRegressionAlgorithm.cs.

/** Basic template algorithm simply initializes the date range and cash */
export class QuitInInitializationRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.addEquity("SPY", Resolution.Daily);
    this.quit();
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    throw Object.assign(new Error("Algorithm should have stopped!"), { name: "ValueError" });
  }
}
