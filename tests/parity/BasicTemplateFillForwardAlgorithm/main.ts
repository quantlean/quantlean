// Port of Algorithm.Python/BasicTemplateFillForwardAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/BasicTemplateFillForwardAlgorithm.cs.
// The C# original is the reference (its statistics come from the native, unpatched LEAN on the generated data in
// tests/regression/synthetic-data); where the Python twin diverges from it, this port follows the C#:
//   - start date 2013-10-01 (the Python starts on 2013-10-07)
/** Basic template algorithm simply initializes the date range and cash */
export class BasicTemplateFillForwardAlgorithm extends QCAlgorithm {
  declare _asur: QCSymbol;

  initialize() {
    // the C# creates the symbol in a field initializer; the bridge is only available once Initialize runs
    this._asur = QCSymbol.create("ASUR", SecurityType.Equity, Market.USA);
    this.setStartDate(2013, 10, 1); // Set Start Date
    this.setEndDate(2013, 11, 30); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.addSecurity(SecurityType.Equity, "ASUR", Resolution.Second);
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._asur, 1);
      this.debug("Purchased Stock");
    }
  }
}
