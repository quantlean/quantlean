// Port of Algorithm.Python/UserDefinedUniverseAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UserDefinedUniverseAlgorithm.cs.
import * as py from '../_prelude/py';

export class UserDefinedUniverseAlgorithm extends QCAlgorithm {
  declare _symbols: any;

  initialize() {
    this.setCash(100000);
    this.setStartDate(2015, 1, 1);
    this.setEndDate(2015, 12, 1);
    this._symbols = ["SPY", "GOOG", "IBM", "AAPL", "MSFT", "CSCO", "ADBE", "WMT"];
    this.universeSettings.resolution = Resolution.Hour;
    this.addUniverse("my_universe_name", Resolution.Hour, this.selection.bind(this));
  }

  selection(time: Date) {
    const index = ((py.hour(time) % py.len(this._symbols)) + py.len(this._symbols)) % py.len(this._symbols);
    return [this._symbols[index]];
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const removed of py.iter(changes.removedSecurities)) {
      if (removed.invested) {
        this.liquidate(removed.symbol);
      }
    }
    for (const added of py.iter(changes.addedSecurities)) {
      this.setHoldings(added.symbol, (1 / py.len(changes.addedSecurities)));
    }
  }
}
