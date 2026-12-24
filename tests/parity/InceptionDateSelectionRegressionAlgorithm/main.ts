// Port of Algorithm.Python/InceptionDateSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/InceptionDateSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class InceptionDateSelectionRegressionAlgorithm extends QCAlgorithm {
  declare changes: any;

  initialize() {
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 10, 31);
    this.setCash(100000);
    this.changes = null;
    this.universeSettings.resolution = Resolution.Hour;
    // select IBM once a week, empty universe the other days
    this.addUniverseSelection(new CustomUniverseSelectionModel("my-custom-universe", (dt: any) => (((py.day(dt) % 7) + 7) % 7 === 0 ? ["IBM"] : [])));
    // Adds SPY 5 days after StartDate and keeps it in Universe
    this.addUniverseSelection(new InceptionDateUniverseSelectionModel("spy-inception", { SPY: py.add(this.startDate, py.timedelta({ days: 5 })) }));
  }

  onData(slice: Slice) {
    if (this.changes == null) {
      return;
    }
    // we'll simply go long each security we added to the universe
    for (const security of py.iter(this.changes.addedSecurities)) {
      this.setHoldings(security.symbol, 0.5);
    }
    this.changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.removedSecurities)) {
      this.liquidate(security.symbol, "Removed from Universe");
    }
    this.changes = changes;
  }
}
