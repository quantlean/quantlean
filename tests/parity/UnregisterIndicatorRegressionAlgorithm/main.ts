// Port of Algorithm.Python/UnregisterIndicatorRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UnregisterIndicatorRegressionAlgorithm.cs.

export class UnregisterIndicatorRegressionAlgorithm extends QCAlgorithm {
  declare _symbols: any;
  declare _trin: any;
  declare _trin2: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    const spy = this.addEquity("SPY");
    const ibm = this.addEquity("IBM");
    this._symbols = [spy.symbol, ibm.symbol];
    this._trin = this.trin(this._symbols, Resolution.Minute);
    this._trin2 = null;
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (this._trin.isReady) {
      this._trin.reset();
      this.unregisterIndicator(this._trin);
      // let's create a new one with a different resolution
      this._trin2 = this.trin(this._symbols, Resolution.Hour);
    }
    if ((!(this._trin2 == null) && this._trin2.isReady)) {
      if (this._trin.isReady) {
        throw Object.assign(new Error("Indicator should have stopped getting updates!"), { name: "ValueError" });
      }
      if (!this.portfolio.invested) {
        this.setHoldings(this._symbols[0], 0.5);
        this.setHoldings(this._symbols[1], 0.5);
      }
    }
  }
}
