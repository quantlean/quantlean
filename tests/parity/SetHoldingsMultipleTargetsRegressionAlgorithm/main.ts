// Port of Algorithm.Python/SetHoldingsMultipleTargetsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SetHoldingsMultipleTargetsRegressionAlgorithm.cs.

export class SetHoldingsMultipleTargetsRegressionAlgorithm extends QCAlgorithm {
  declare _ibm: any;
  declare _spy: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    // use leverage 1 so we test the margin impact ordering
    this._spy = this.addEquity("SPY", Resolution.Minute, Market.USA, false, 1).symbol;
    this._ibm = this.addEquity("IBM", Resolution.Minute, Market.USA, false, 1).symbol;
  }

  // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
  // Commented so regression algorithm is more sensitive
  // self.settings.minimum_order_margin_portfolio_percentage = 0.005
  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings([new PortfolioTarget(this._spy, 0.8), new PortfolioTarget(this._ibm, 0.2)]);
    } else {
      this.setHoldings([new PortfolioTarget(this._ibm, 0.8), new PortfolioTarget(this._spy, 0.2)]);
    }
  }
}
