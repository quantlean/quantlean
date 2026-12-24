// Port of Algorithm.Python/CustomDataLinkedIconicTypeAddDataOnSecuritiesChangedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataLinkedIconicTypeAddDataOnSecuritiesChangedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataLinkedIconicTypeAddDataOnSecuritiesChangedRegressionAlgorithm extends QCAlgorithm {
  declare customSymbols: any;

  initialize() {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 4, 7);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverseSelection(new CoarseFundamentalUniverseSelectionModel(this.coarseSelector.bind(this)));
  }

  coarseSelector(coarse: any) {
    return [QCSymbol.create("AAPL", SecurityType.Equity, Market.USA), QCSymbol.create("BAC", SecurityType.Equity, Market.USA), QCSymbol.create("FB", SecurityType.Equity, Market.USA), QCSymbol.create("GOOGL", SecurityType.Equity, Market.USA), QCSymbol.create("GOOG", SecurityType.Equity, Market.USA), QCSymbol.create("IBM", SecurityType.Equity, Market.USA)];
  }

  onData(data: Slice) {
    let aapl: any;
    if ((!this.portfolio.invested && py.len(this.transactions.getOpenOrders()) === 0)) {
      aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
      this.setHoldings(aapl, 0.5);
    }
    for (const customSymbol of py.iter(this.customSymbols)) {
      if (!py.truthy(this.activeSecurities.containsKey(customSymbol.underlying))) {
        throw Object.assign(new Error(`Custom data underlying (${customSymbol.underlying}) Symbol was not found in active securities`), { name: "AssertionError" });
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    let iterated: any;
    iterated = false;
    for (const added of py.iter(changes.addedSecurities)) {
      if (!py.truthy(iterated)) {
        this.customSymbols = [];
        iterated = true;
      }
      this.customSymbols.push(this.addData(LinkedData, added.symbol, Resolution.Daily).symbol);
    }
  }
}
