// Port of Algorithm.Python/WeeklyUniverseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/WeeklyUniverseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class WeeklyUniverseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare _changes: any;

  initialize() {
    this.setCash(100000);
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 10, 31);
    this.universeSettings.resolution = Resolution.Hour;
    // select IBM once a week, empty universe the other days
    this.addUniverse("my-custom-universe", (dt: any) => (((py.day(dt) % 7) + 7) % 7 === 0 ? ["IBM"] : []));
  }

  onData(slice: Slice) {
    if (!this._changes) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this._changes.removedSecurities)) {
      if (security.invested) {
        this.log(py.format("{} Liquidate {}", this.time, security.symbol));
        this.liquidate(security.symbol);
      }
    }
    // we'll simply go long each security we added to the universe
    for (const security of py.iter(this._changes.addedSecurities)) {
      if (!security.invested) {
        this.log(py.format("{} Buy {}", this.time, security.symbol));
        this.setHoldings(security.symbol, 1);
      }
    }
    this._changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this._changes = changes;
  }
}
