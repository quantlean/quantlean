// Port of Algorithm.Python/CustomDataBitcoinAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataBitcoinAlgorithm.cs.
import * as py from '../_prelude/py';
/* TODO(py2ts): import pytz */
// TODO(py2ts) items: 1

export class CustomDataBitcoinAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2011, 9, 13);
    this.setEndDate(py.sub(py.dateOf(new Date()), py.timedelta({ days: 1 })));
    this.setCash(100000);
    // Define the symbol and "type" of our generic data:
    this.addData(Bitcoin, "BTC");
  }

  onData(data: Slice) {
    if (!py.truthy(data.containsKey("BTC"))) {
      return;
    }
    const close = py.getItem(data, "BTC").close;
    // If we don't have any bitcoin "SHARES" -- invest"
    if (!this.portfolio.invested) {
      this.setHoldings("BTC", 1);
      this.debug(py.format("Buying BTC 'Shares': BTC: {0}", close));
    }
    this.debug(py.format("Time: {0} {1}", new Date(), close));
  }
}

/** Custom Data Type: Bitcoin data from Quandl - http://www.quandl.com/help/api-for-bitcoin-data */
export class Bitcoin extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLiveMode: any) {
    if (py.truthy(isLiveMode)) {
      return new SubscriptionDataSource("https://www.bitstamp.net/api/ticker/", SubscriptionTransportMedium.Rest);
    }
    // return "http://my-ftp-server.com/futures-data-" + date.to_string("Ymd") + ".zip"
    // OR simply return a fixed small data file. Large files will slow down your backtest
    return new SubscriptionDataSource("https://www.quantconnect.com/api/v2/proxy/quandl/api/v3/datasets/BCHARTS/BITSTAMPUSD.csv?order=asc&api_key=WyAazVXnq7ATy_fefTqm", SubscriptionTransportMedium.RemoteFile);
  }

  reader(config: any, line: any, date: any, isLiveMode: any) {
    let liveBtc: any;
    let value: any;
    let data: any;
    const coin = new Bitcoin();
    coin.symbol = config.symbol;
    if (py.truthy(isLiveMode)) {
      try {
        liveBtc = JSON.parse(line);
        // If value is zero, return None
        value = py.getItem(liveBtc, "last");
        if (value === 0) {
          return null as any;
        }
        coin.endTime = new Date();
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
        return null as any;
      }
    }
    // Example Line Format:
    // Date      Open   High    Low     Close   Volume (BTC)    Volume (Currency)   Weighted Price
    // 2011-09-13 5.8    6.0     5.65    5.97    58.37138238,    346.0973893944      5.929230648356
    if (!((py.truthy(line.trim()) && py.truthy(py.isdigit(py.getItem(line, 0)))))) {
      return null as any;
    }
    try {
      data = line.split(",");
      // If value is zero, return None
      value = data[4];
      if (value === 0) {
        return null as any;
      }
      coin.time = py.strptime(data[0], "%Y-%m-%d");
      coin.endTime = py.add(coin.time, py.timedelta({ days: 1 }));
      coin.value = value;
      coin.open = py.float(data[1]);
      coin.high = py.float(data[2]);
      coin.low = py.float(data[3]);
      coin.close = py.float(data[4]);
      coin.volumeBTC = py.float(data[5]);
      coin.volumeUSD = py.float(data[6]);
      coin.weightedPrice = py.float(data[7]);
      return coin;
    } catch (e: any) {
      return null as any;
    }
    return null as any; // Python falls through to None
  }
}
