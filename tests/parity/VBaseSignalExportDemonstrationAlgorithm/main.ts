// Port of Algorithm.Python/VBaseSignalExportDemonstrationAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/VBaseSignalExportDemonstrationAlgorithm.cs.

export class VBaseSignalExportDemonstrationAlgorithm extends QCAlgorithm {
  declare _sentSignal: any;
  declare _symbols: any;
  declare targets: any;
  declare vbaseApikey: any;
  declare vbaseCollectionName: any;

  /** Initialize the date */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000); // Set Strategy Cash
    this.vbaseApikey = "YOUR VBASE API KEY";
    this.vbaseCollectionName = "YOUR VBASE COLLECTION NAME";
    this._symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA), QCSymbol.create("IBM", SecurityType.Equity, Market.USA)];
    for (const symbol of this._symbols) {
      this.addEquity(symbol);
    }
    this._sentSignal = false;
    this.signalExport.addSignalExportProvider(new VBaseSignalExport(this.vbaseApikey, this.vbaseCollectionName));
  }

  onData(data: Slice) {
    if (this._sentSignal) {
      return;
    }
    this._sentSignal = true;
    this.targets = [];
    this.targets.push(new PortfolioTarget(this._symbols[0], 0.25)); // SPY 25% of the portfolio
    this.targets.push(new PortfolioTarget(this._symbols[1], 0.75)); // IBM 75% of the portfolio
    this.signalExport.setTargetPortfolio(this.targets);
  }
}
