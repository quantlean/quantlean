// Port of Algorithm.Python/FundamentalUniverseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FundamentalUniverseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FundamentalUniverseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare changes: any;

  initialize() {
    this.setStartDate(2014, 3, 26);
    this.setEndDate(2014, 4, 7);
    this.universeSettings.resolution = Resolution.Daily;
    this.addEquity("SPY");
    this.addEquity("AAPL");
    this.setUniverseSelection(new FundamentalUniverseSelectionModelTest());
    this.changes = null;
  }

  onData(data: Slice) {
    if (this.changes == null) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this.changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
        this.debug(py.add("Liquidated Stock: ", py.str(security.symbol.value)));
      }
    }
    // we want 50% allocation in each security in our universe
    for (const security of py.iter(this.changes.addedSecurities)) {
      this.setHoldings(security.symbol, 0.02);
    }
    this.changes = null;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    this.changes = changes;
  }
}

export class FundamentalUniverseSelectionModelTest extends FundamentalUniverseSelectionModel {
  select(algorithm: QCAlgorithm, fundamental: any) {
    const sortedByDollarVolume = py.sorted(py.list(fundamental).filter((x: any) => x.price > 1).map((x: any) => x), (x: any) => x.dollarVolume, true);
    // sort descending by P/E ratio
    const sortedByPeRatio = py.sorted(sortedByDollarVolume, (x: any) => x.valuationRatios.peRatio, true);
    // take the top entries from our sorted collection
    return py.list(py.slice(sortedByPeRatio, null, 2)).map((x: any) => x.symbol);
  }
}
