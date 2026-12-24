// Port of Algorithm.Python/CustomDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataRegressionAlgorithm extends QCAlgorithm {
  declare _warmedUpChecked: any;

  initialize() {
    this.setStartDate(2020, 1, 5); // Set Start Date
    this.setEndDate(2020, 1, 10); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    const resolution = (this.liveMode ? Resolution.Second : Resolution.Daily);
    this.addData(Bitcoin, "BTC", resolution);
    const seeder = new FuncSecuritySeeder(this.getLastKnownPrices.bind(this));
    this.setSecurityInitializer((x: any) => seeder.seedSecurity(x));
    this._warmedUpChecked = false;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      if (py.getItem(data, "BTC").close !== 0) {
        this.order("BTC", (this.portfolio.marginRemaining / py.abs((py.getItem(data, "BTC").close + 1))));
      }
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    changes.filterCustomSecurities = false;
    for (const addedSecurity of py.iter(changes.addedSecurities)) {
      if (addedSecurity.symbol.value === "BTC") {
        this._warmedUpChecked = true;
      }
      if (!addedSecurity.hasData) {
        throw Object.assign(new Error(`Security ${addedSecurity.symbol} was not warmed up!`), { name: "ValueError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if (!this._warmedUpChecked) {
      throw Object.assign(new Error("Security was not warmed up!"), { name: "ValueError" });
    }
  }
}

/** Custom Data Type: Bitcoin data from Quandl - https://data.nasdaq.com/databases/BCHAIN */
export class Bitcoin extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean) {
    if (py.truthy(isLiveMode)) {
      return new SubscriptionDataSource("https://www.bitstamp.net/api/ticker/", SubscriptionTransportMedium.Rest);
    }
    // return "http://my-ftp-server.com/futures-data-" + date.to_string("Ymd") + ".zip"
    // OR simply return a fixed small data file. Large files will slow down your backtest
    const subscription = new SubscriptionDataSource("https://www.quantconnect.com/api/v2/proxy/nasdaq/api/v3/datatables/QDL/BITFINEX.csv?code=BTCUSD&api_key=WyAazVXnq7ATy_fefTqm");
    subscription.sort = true;
    return subscription;
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean) {
    let liveBtc: any;
    let value: any;
    let data: any;
    const coin = new Bitcoin();
    coin.symbol = config.symbol;
    if (py.truthy(isLiveMode)) {
      try {
        liveBtc = JSON.parse(line);
        // If value is zero, return coin
        value = py.getItem(liveBtc, "last");
        if (value === 0) {
          return coin;
        }
        coin.time = new Date();
        coin.value = value;
        coin.open = py.float(py.getItem(liveBtc, "open"));
        coin.high = py.float(py.getItem(liveBtc, "high"));
        coin.low = py.float(py.getItem(liveBtc, "low"));
        coin.close = py.float(py.getItem(liveBtc, "last"));
        coin.ask = py.float(py.getItem(liveBtc, "ask"));
        coin.bid = py.float(py.getItem(liveBtc, "bid"));
        coin.volumeBTC = py.float(py.getItem(liveBtc, "volume"));
        coin.weightedPrice = py.float(py.getItem(liveBtc, "vwap"));
        return coin;
      } catch (e: any) {
        return coin;
      }
    }
    // Example Line Format:
    // code    date        high     low      mid      last     bid      ask      volume
    // BTCUSD  2024-10-08  63248.0  61940.0  62246.5  62245.0  62246.0  62247.0  477.91102114
    if (!((py.truthy(line.trim()) && py.truthy(py.isdigit(py.getItem(line, 7)))))) {
      return coin;
    }
    try {
      data = line.split(",");
      coin.time = py.strptime(data[1], "%Y-%m-%d");
      coin.endTime = py.add(coin.time, py.timedelta({ days: 1 }));
      coin.value = py.float(data[5]);
      coin.high = py.float(data[2]);
      coin.low = py.float(data[3]);
      coin.mid = py.float(data[4]);
      coin.close = py.float(data[5]);
      coin.bid = py.float(data[6]);
      coin.ask = py.float(data[7]);
      coin.volumeBTC = py.float(data[8]);
      return coin;
    } catch (e: any) {
      return coin;
    }
    return null as any; // Python falls through to None
  }
}
