// Port of Algorithm.Python/ShortInterestFeeRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ShortInterestFeeRegressionAlgorithm.cs.

export class ShortInterestFeeRegressionAlgorithm extends QCAlgorithm {
  declare _long: any;
  declare _short: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this._short = this.addEquity("SPY", Resolution.Hour);
    this._long = this.addEquity("AAPL", Resolution.Hour);
    for (const security of [this._short, this._long]) {
      security.setShortableProvider(new LocalDiskShortableProvider("testbrokerage"));
      security.marginInterestRateModel = new ShortMarginInterestRateModel();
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
      this.setHoldings("SPY", -0.5);
      this.setHoldings("AAPL", 0.5);
    }
  }

  onEndOfAlgorithm() {
    if (this._short.marginInterestRateModel.amount >= 0) {
      throw new RegressionTestException("Expected short fee interest rate to be charged");
    }
    if (this._long.marginInterestRateModel.amount <= 0) {
      throw new RegressionTestException("Expected short fee interest rate to be earned");
    }
  }
}
