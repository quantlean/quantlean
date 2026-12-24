// Port of Algorithm.Python/CustomDataUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataUniverseRegressionAlgorithm extends QCAlgorithm {
  declare _selectionTime: any;
  declare currentUnderlyingSymbols: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 3, 31);
    this.currentUnderlyingSymbols = new Set();
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse(CoarseFundamental, "custom-data-universe", this.selection.bind(this));
    this._selectionTime = [py.datetime(2014, 3, 24), py.datetime(2014, 3, 25), py.datetime(2014, 3, 26), py.datetime(2014, 3, 27), py.datetime(2014, 3, 28), py.datetime(2014, 3, 29)];
  }

  selection(coarse: any) {
    this.debug(`Universe selection called: ${py.str(this.time)} Count: ${py.len(coarse)}`);
    const expectedTime = this._selectionTime.shift();
    if (!py.eq(expectedTime, this.time)) {
      throw Object.assign(new Error(`Unexpected selection time ${py.str(this.time)} expected ${expectedTime}`), { name: "ValueError" });
    }
    // sort descending by daily dollar volume
    const sortedByDollarVolume = py.sorted(coarse, (x: any) => x.dollarVolume, true);
    // return the symbol objects of the top entries from our sorted collection
    const underlyingSymbols = py.list(py.slice(sortedByDollarVolume, null, 10)).map((x: any) => x.symbol);
    const customSymbols: any[] = [];
    for (const symbol of underlyingSymbols) {
      customSymbols.push(QCSymbol.createBase(MyPyCustomData, symbol));
    }
    return py.add(underlyingSymbols, customSymbols);
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let customData: any;
    if (!this.portfolio.invested) {
      customData = data.get(MyPyCustomData);
      if (py.len(customData) > 0) {
        for (const symbol of py.sorted(this.currentUnderlyingSymbols, (x: any) => x.id.symbol)) {
          if (!(py.getItem(this.securities, symbol).hasData)) {
            continue;
          }
          this.setHoldings(symbol, (1 / py.len(this.currentUnderlyingSymbols)));
          if (py.len(py.list(py.keys(customData)).filter((x: any) => py.eq(x.underlying, symbol)).map((x: any) => x)) === 0) {
            throw Object.assign(new Error(`Custom data was not found for symbol ${symbol}`), { name: "ValueError" });
          }
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this._selectionTime) !== 0) {
      throw Object.assign(new Error(`Unexpected selection times, missing ${py.len(this._selectionTime)}`), { name: "ValueError" });
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.addedSecurities)) {
      if (security.symbol.securityType === SecurityType.Base) {
        continue;
      }
      this.currentUnderlyingSymbols.add(security.symbol);
    }
    for (const security of py.iter(changes.removedSecurities)) {
      if ((security.symbol.securityType === SecurityType.Base || !(py.contains(this.currentUnderlyingSymbols, security.symbol)))) {
        continue;
      }
      py.remove(this.currentUnderlyingSymbols, security.symbol);
    }
  }
}

export class MyPyCustomData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLiveMode: any) {
    const source = `${Globals.DataFolder}/equity/usa/daily/${py.str(LeanData.generateZipFileName(config.symbol, date, config.resolution, config.tickType))}`;
    return new SubscriptionDataSource(source);
  }

  reader(config: any, line: any, date: any, isLiveMode: any) {
    const csv = line.split(",");
    const _scaleFactor = (1 / 10000);
    const custom = new MyPyCustomData();
    custom.symbol = config.symbol;
    custom.time = py.strptime(csv[0], "%Y%m%d %H:%M");
    custom.open = (py.float(csv[1]) * _scaleFactor);
    custom.high = (py.float(csv[2]) * _scaleFactor);
    custom.low = (py.float(csv[3]) * _scaleFactor);
    custom.close = (py.float(csv[4]) * _scaleFactor);
    custom.value = (py.float(csv[4]) * _scaleFactor);
    custom.period = Time.OneDay;
    custom.endTime = py.add(custom.time, custom.period);
    return custom;
  }
}
