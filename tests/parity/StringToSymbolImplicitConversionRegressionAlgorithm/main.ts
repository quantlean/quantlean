// Port of Algorithm.Python/StringToSymbolImplicitConversionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StringToSymbolImplicitConversionRegressionAlgorithm.cs.

export class StringToSymbolImplicitConversionRegressionAlgorithm extends QCAlgorithm {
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
    const ticket = this.marketOrder("PEPE", 1);
    if (ticket.status !== OrderStatus.Invalid) {
      throw new Error(`Expected order to be invalid since PEPE is not a valid ticker, but was ${ticket.status}`);
    }
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }
}
