// Port of Algorithm.Python/DropboxUniverseSelectionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DropboxUniverseSelectionAlgorithm.cs.
import * as py from '../_prelude/py';
/* TODO(py2ts): import base64 */
// TODO(py2ts) items: 1

export class DropboxUniverseSelectionAlgorithm extends QCAlgorithm {
  declare _backtestSymbolsPerDay: any;
  declare _changes: any;
  declare _currentUniverse: any;

  initialize() {
    this.setStartDate(2017, 7, 4);
    this.setEndDate(2018, 7, 4);
    this._backtestSymbolsPerDay = new Map<any, any>();
    this._currentUniverse = [];
    this.universeSettings.resolution = Resolution.Daily;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.addUniverse("my-dropbox-universe", this.selector.bind(this));
  }

  selector(date: Date) {
    let str: any;
    let byteKey: any;
    let headers: any;
    let data: any;
    if (this.liveMode) {
      str = this.download("https://www.dropbox.com/s/2l73mu97gcehmh7/daily-stock-picker-live.csv?dl=1");
      // if we have a file for today, return symbols, else leave universe unchanged
      this._currentUniverse = (py.len(str) > 0 ? str.split(",") : this._currentUniverse);
      return this._currentUniverse;
    }
    // backtest - first cache the entire file
    if (py.len(this._backtestSymbolsPerDay) === 0) {
      byteKey = py.b64encode(Buffer.from("UserName:Password", "ASCII" as BufferEncoding));
      // The headers must be passed to the Download method as dictionary
      headers = { Authorization: `Basic (${py.decode(byteKey)})` };
      str = this.download("https://www.dropbox.com/s/ae1couew5ir3z9y/daily-stock-picker-backtest.csv?dl=1", headers);
      for (const line of py.splitlines(str)) {
        data = line.split(",");
        py.setItem(this._backtestSymbolsPerDay, data[0], py.slice(data, 1));
      }
    }
    const index = py.strftime(date, "%Y%m%d");
    this._currentUniverse = py.get(this._backtestSymbolsPerDay, index, this._currentUniverse);
    return this._currentUniverse;
  }

  onData(slice: Slice) {
    if (slice.bars.count === 0) {
      return;
    }
    if (!this._changes) {
      return;
    }
    // start fresh
    this.liquidate();
    const percentage = (1 / slice.bars.count);
    for (const tradeBar of py.values(slice.bars)) {
      this.setHoldings(tradeBar.symbol, percentage);
    }
    // reset changes
    this._changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this._changes = changes;
  }
}
