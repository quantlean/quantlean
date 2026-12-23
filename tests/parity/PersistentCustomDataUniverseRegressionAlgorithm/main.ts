// Port of Algorithm.Python/PersistentCustomDataUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PersistentCustomDataUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class PersistentCustomDataUniverseRegressionAlgorithm extends QCAlgorithm {
  declare _dataReceived: any;
  declare _universeSymbol: any;

  initialize() {
    this.setStartDate(2018, 6, 1);
    this.setEndDate(2018, 6, 19);
    const universe = this.addUniverse(StockDataSource, "my-stock-data-source", Resolution.Daily, this.universeSelector.bind(this));
    this._universeSymbol = universe.symbol;
    this.retrieveHistoricalData();
    this._dataReceived = false;
  }

  universeSelector(data: any) {
    return py.list(data).map((x: any) => x.symbol);
  }

  retrieveHistoricalData() {
    const history = py.list(this.history(StockDataSource, this._universeSymbol, py.datetime(2018, 1, 1), py.datetime(2018, 6, 1), Resolution.Daily));
    if (py.len(history) === 0) {
      throw Object.assign(new Error(`No historical data received for symbol ${this._universeSymbol}.`), { name: "AssertionError" });
    }
    // Ensure all values are of type StockDataSource
    for (const item of history) {
      if (!((item instanceof StockDataSource))) {
        throw Object.assign(new Error(`Unexpected data type in history. Expected StockDataSource but received ${py.typeName(item)}.`), { name: "AssertionError" });
      }
    }
  }

  onData(slice: Slice) {
    if (!py.contains(slice, this._universeSymbol)) {
      throw Object.assign(new Error(`No data received for the universe symbol: ${this._universeSymbol}.`), { name: "AssertionError" });
    }
    if (!this._dataReceived) {
      this.retrieveHistoricalData();
    }
    this._dataReceived = true;
  }

  onEndOfAlgorithm() {
    if (!this._dataReceived) {
      throw Object.assign(new Error("No data was received after the universe selection."), { name: "AssertionError" });
    }
  }
}

export class StockDataSource extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLive: boolean) {
    const source = "../../../Tests/TestData/daily-stock-picker-backtest.csv";
    return new SubscriptionDataSource(source);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLive: boolean) {
    let csv: any;
    if (!((py.truthy(line.trim()) && py.truthy(py.isdigit(py.getItem(line, 0)))))) {
      return null as any;
    }
    const stocks = new StockDataSource();
    stocks.symbol = config.symbol;
    try {
      csv = line.split(",");
      stocks.time = py.strptime(csv[0], "%Y%m%d");
      stocks.endTime = py.add(stocks.time, this.period);
      stocks.symbols = py.slice(csv, 1);
    } catch (e: any) {
      return null as any;
    }
    return stocks;
  }

  get period() {
    return py.timedelta({ days: 1 });
  }
}
