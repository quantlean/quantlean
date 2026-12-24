// Port of Algorithm.Python/UniverseSelectionDefinitionsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UniverseSelectionDefinitionsAlgorithm.cs.
import * as py from '../_prelude/py';

export class UniverseSelectionDefinitionsAlgorithm extends QCAlgorithm {
  declare changes: any;
  declare onSecuritiesChangedWasCalled: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2014, 3, 24); // Set Start Date
    this.setEndDate(2014, 3, 28); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // add universe for the top 3 stocks by dollar volume
    this.addUniverse(this.universe.top(3));
    this.changes = null;
    this.onSecuritiesChangedWasCalled = false;
  }

  onData(data: Slice) {
    if (this.changes == null) {
      return;
    }
    // liquidate securities that fell out of our universe
    for (const security of py.iter(this.changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    // invest in securities just added to our universe
    for (const security of py.iter(this.changes.addedSecurities)) {
      if (!security.invested) {
        this.marketOrder(security.symbol, 10);
      }
    }
    this.changes = null;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    this.changes = changes;
    this.onSecuritiesChangedWasCalled = true;
  }

  onEndOfAlgorithm() {
    if (!this.onSecuritiesChangedWasCalled) {
      throw Object.assign(new Error("OnSecuritiesChanged() method was never called!"), { name: "AssertionError" });
    }
  }
}
