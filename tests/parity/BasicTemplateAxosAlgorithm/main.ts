// Port of Algorithm.Python/BasicTemplateAxosAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateAxosAlgorithm.cs.

/** Basic template algorithm simply initializes the date range and cash */
export class BasicTemplateAxosAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.setBrokerageModel(BrokerageName.Axos);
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
      this.setHoldings("SPY", 0.25);
      this.debug("Purchased SPY!");
    }
  }
}
