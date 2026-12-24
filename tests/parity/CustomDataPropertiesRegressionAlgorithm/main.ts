// Port of Algorithm.Python/CustomDataPropertiesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataPropertiesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomDataPropertiesRegressionAlgorithm extends QCAlgorithm {
  declare _bitcoin: any;

  initialize() {
    this.setStartDate(2018, 4, 5); // Set Start Date
    this.setEndDate(2018, 4, 10); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Define our custom data properties and exchange hours
    const ticker = "BTC";
    const properties = new SymbolProperties("Bitcoin", "USD", 1, 0.01, 0.01, ticker);
    const exchangeHours = SecurityExchangeHours.alwaysOpen(TimeZones.NewYork);
    // Add the custom data to our algorithm with our custom properties and exchange hours
    this._bitcoin = this.addData(Bitcoin, ticker, properties, exchangeHours, undefined, false, 1);
    // Verify our symbol properties were changed and loaded into this security
    if (!py.eq(this._bitcoin.symbolProperties, properties)) {
      throw Object.assign(new Error("Failed to set and retrieve custom SymbolProperties for BTC"), { name: "AssertionError" });
    }
    // Verify our exchange hours were changed and loaded into this security
    if (!py.eq(this._bitcoin.exchange.hours, exchangeHours)) {
      throw Object.assign(new Error("Failed to set and retrieve custom ExchangeHours for BTC"), { name: "AssertionError" });
    }
    // For regression purposes on AddData overloads, this call is simply to ensure Lean can accept this
    // with default params and is not routed to a breaking function.
    this.addData(Bitcoin, "BTCUSD");
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      if (py.getItem(data, "BTC").close !== 0) {
        this.order("BTC", (this.portfolio.marginRemaining / py.abs((py.getItem(data, "BTC").close + 1))));
      }
    }
  }

  onEndOfAlgorithm() {
    this.symbolPropertiesDatabase.setEntry(Market.USA, MarketHoursDatabase.getDatabaseSymbolKey(this._bitcoin.symbol), SecurityType.Base, SymbolProperties.getDefault("USD"));
  }
}

/** Custom Data Type: Bitcoin data from Quandl - http://www.quandl.com/help/api-for-bitcoin-data */
export class Bitcoin extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean) {
    if (py.truthy(isLiveMode)) {
      return new SubscriptionDataSource("https://www.bitstamp.net/api/ticker/", SubscriptionTransportMedium.Rest);
    }
    // Read from a local data file so the test is deterministic instead of depending on a remote source
    const source = `${Globals.DataFolder}/crypto/coinbase/daily/btcusd_trade.zip`;
    return new SubscriptionDataSource(source, SubscriptionTransportMedium.LocalFile, FileFormat.Csv);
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
        // If value is zero, return None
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
    // date            open     high     low      close    volume
    // 20180405 00:00  6791.68  6933.11  6568.64  6785.85  13832.668772
    try {
      data = line.split(",");
      coin.time = py.strptime(data[0], "%Y%m%d %H:%M");
      coin.endTime = py.add(coin.time, py.timedelta({ days: 1 }));
      coin.value = py.float(data[4]);
      coin.open = py.float(data[1]);
      coin.high = py.float(data[2]);
      coin.low = py.float(data[3]);
      coin.close = py.float(data[4]);
      coin.volumeBTC = py.float(data[5]);
      return coin;
    } catch (e: any) {
      return coin;
    }
    return null as any; // Python falls through to None
  }
}
