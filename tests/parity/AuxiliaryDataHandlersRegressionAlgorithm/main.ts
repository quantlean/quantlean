// Port of Algorithm.Python/AuxiliaryDataHandlersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AuxiliaryDataHandlersRegressionAlgorithm.cs.

export class AuxiliaryDataHandlersRegressionAlgorithm extends QCAlgorithm {
  declare _onDelistingsCalled: any;
  declare _onDividends: any;
  declare _onSplits: any;
  declare _onSymbolChangedEvents: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2007, 5, 16);
    this.setEndDate(2015, 1, 1);
    this.universeSettings.resolution = Resolution.Daily;
    // will get delisted
    this.addEquity("AAA.1");
    // gets remapped
    this.addEquity("SPWR");
    // has a split & dividends
    this.addEquity("AAPL");
  }

  onDelistings(delistings: Delistings) {
    this._onDelistingsCalled = true;
  }

  onSymbolChangedEvents(symbolsChanged: SymbolChangedEvents) {
    this._onSymbolChangedEvents = true;
  }

  onSplits(splits: Splits) {
    this._onSplits = true;
  }

  onDividends(dividends: Dividends) {
    this._onDividends = true;
  }

  onEndOfAlgorithm() {
    if (!this._onDelistingsCalled) {
      throw Object.assign(new Error("OnDelistings was not called!"), { name: "ValueError" });
    }
    if (!this._onSymbolChangedEvents) {
      throw Object.assign(new Error("OnSymbolChangedEvents was not called!"), { name: "ValueError" });
    }
    if (!this._onSplits) {
      throw Object.assign(new Error("OnSplits was not called!"), { name: "ValueError" });
    }
    if (!this._onDividends) {
      throw Object.assign(new Error("OnDividends was not called!"), { name: "ValueError" });
    }
  }
}
