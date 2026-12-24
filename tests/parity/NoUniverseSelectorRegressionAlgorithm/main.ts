// Port of Algorithm.Python/NoUniverseSelectorRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NoUniverseSelectorRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class NoUniverseSelectorRegressionAlgorithm extends QCAlgorithm {
  declare changes: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 3, 31);
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse(CoarseFundamental);
    this.changes = null;
  }

  onData(data: Slice) {
    if (!this.changes) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this.changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    const activeAndWithDataSecurities = py.sum(py.gen(this.activeSecurities, (x: any) => x.value.hasData));
    // we want 1/N allocation in each security in our universe
    for (const security of py.iter(this.changes.addedSecurities)) {
      if (security.hasData) {
        this.setHoldings(security.symbol, (1 / activeAndWithDataSecurities));
      }
    }
    this.changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this.changes = changes;
  }
}
