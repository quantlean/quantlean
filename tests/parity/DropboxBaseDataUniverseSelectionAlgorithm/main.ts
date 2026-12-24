// Port of Algorithm.Python/DropboxBaseDataUniverseSelectionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DropboxBaseDataUniverseSelectionAlgorithm.cs.
import * as py from '../_prelude/py';
// py2ts: manual — getSource uses FileFormat.FoldingCollection as the C# version does (the Python version relies on pythonnet internals)

export class DropboxBaseDataUniverseSelectionAlgorithm extends QCAlgorithm {
  declare _changes: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.setStartDate(2017, 7, 6);
    this.setEndDate(2018, 7, 4);
    const universe = this.addUniverse(StockDataSource, this.stockDataSource.bind(this));
    const historicalSelectionData = this.history(universe, 3);
    if (py.len(historicalSelectionData) !== 3) {
      throw Object.assign(new Error(`Unexpected universe data count ${py.len(historicalSelectionData)}`), { name: "ValueError" });
    }
    // Python: DataFrame["symbols"] (one row per day); C#: each BaseDataCollection holds the single StockDataSource of the day
    for (const universeData of py.iter(historicalSelectionData)) {
      const stockDataSource = py.list<any>(universeData)[0];
      if (py.len(stockDataSource.symbols) !== 5) {
        throw Object.assign(new Error(`Unexpected universe data received`), { name: "ValueError" });
      }
    }
    this._changes = null;
  }

  stockDataSource(data: any) {
    const list = [];
    for (const item of py.iter(data)) {
      for (const symbol of py.getItem(item, "Symbols")) {
        list.push(symbol);
      }
    }
    return list;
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

export class StockDataSource extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean) {
    const url = (py.truthy(isLiveMode) ? "https://www.dropbox.com/s/2l73mu97gcehmh7/daily-stock-picker-live.csv?dl=1" : "https://www.dropbox.com/s/ae1couew5ir3z9y/daily-stock-picker-backtest.csv?dl=1");
    // as the C# version: FoldingCollection folds the rows of a day into one BaseDataCollection (universe history and selection)
    return new SubscriptionDataSource(url, SubscriptionTransportMedium.RemoteFile, FileFormat.FoldingCollection);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean) {
    if (!((py.truthy(line.trim()) && py.truthy(py.isdigit(py.getItem(line, 0)))))) {
      return null as any;
    }
    const stocks = new StockDataSource();
    stocks.symbol = config.symbol;
    const csv = line.split(",");
    if (py.truthy(isLiveMode)) {
      stocks.time = date;
      stocks.symbols = csv;
    } else {
      stocks.time = py.strptime(csv[0], "%Y%m%d");
      stocks.symbols = py.slice(csv, 1);
    }
    return stocks;
  }
}
