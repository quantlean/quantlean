// Port of Algorithm.Python/BubbleAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BubbleAlgorithm.cs. py2ts: manual
import * as py from '../_prelude/py';

export class BubbleAlgorithm extends QCAlgorithm {
  declare _c: any;
  declare _cCopy: any;
  declare _counter: any;
  declare _counter2: any;
  declare _currCape: any;
  declare _macd: any;
  declare _macdDic: any;
  declare _newLow: any;
  declare _rsi: any;
  declare _rsiDic: any;
  declare _symbols: any;

  initialize() {
    this.setCash(100000);
    this.setStartDate(1998, 1, 1);
    this.setEndDate(2014, 6, 1);
    this._symbols = [];
    [this._macdDic, this._rsiDic] = [new Map<any, any>(), new Map<any, any>()];
    [this._newLow, this._currCape] = [null, null];
    [this._counter, this._counter2] = [0, 0];
    [this._c, this._cCopy] = [[0, 0, 0, 0], [0, 0, 0, 0]]; // np.empty([4]): the first four values are written before being read
    this._symbols.push("SPY");
    // add CAPE data
    this.addData(Cape, "CAPE");
    // # Present Social Media Stocks:
    // self._symbols.append("FB"), self._symbols.append("LNKD"),self._symbols.append("GRPN"), self._symbols.append("TWTR")
    // self.set_start_date(2011, 1, 1)
    // self.set_end_date(2014, 12, 1)
    // # 2008 Financials
    // self._symbols.append("C"), self._symbols.append("AIG"), self._symbols.append("BAC"), self._symbols.append("HBOS")
    // self.set_start_date(2003, 1, 1)
    // self.set_end_date(2011, 1, 1)
    // # 2000 Dot.com
    // self._symbols.append("IPET"), self._symbols.append("WBVN"), self._symbols.append("GCTY")
    // self.set_start_date(1998, 1, 1)
    // self.set_end_date(2000, 1, 1)
    for (const stock of this._symbols) {
      this.addSecurity(SecurityType.Equity, stock, Resolution.Minute);
      this._macd = this.macd(stock, 12, 26, 9, MovingAverageType.Exponential, Resolution.Daily);
      py.setItem(this._macdDic, stock, this._macd);
      this._rsi = this.rsi(stock, 14, MovingAverageType.Exponential, Resolution.Daily);
      py.setItem(this._rsiDic, stock, this._rsi);
    }
  }

  // Trying to find if current Cape is the lowest Cape in three months to indicate selling period
  onData(data: Slice) {
    if ((this._currCape && this._newLow != null)) {
      try {
        if ((this._currCape > 20 && this._newLow === false)) {
          for (const stock of this._symbols) {
            if ((py.getItem(this.securities, stock).holdings.quantity === 0 && py.getItem(this._rsiDic, stock).current.value < 70 && py.getItem(this.securities, stock).price !== 0 && this.portfolio.cash > (py.getItem(this.securities, stock).price * 100) && py.hour(this.time) === 9 && py.minute(this.time) === 31)) {
              this.buyStock(stock);
            }
            // Utilize RSI for overbought territories and liquidate that stock
            if ((py.getItem(this._rsiDic, stock).current.value > 70 && py.getItem(this.securities, stock).holdings.quantity > 0 && py.hour(this.time) === 9 && py.minute(this.time) === 31)) {
              this.sellStock(stock);
            }
          }
        } else if (this._newLow) {
          for (const stock of this._symbols) {
            if ((py.getItem(this.securities, stock).holdings.quantity > 0 && py.getItem(this._rsiDic, stock).current.value > 30 && py.hour(this.time) === 9 && py.minute(this.time) === 31)) {
              this.sellStock(stock);
            } else if ((py.getItem(this.securities, stock).holdings.quantity === 0 && py.getItem(this._rsiDic, stock).current.value < 30 && py.getItem(this.securities, stock).price !== 0 && this.portfolio.cash > (py.getItem(this.securities, stock).price * 100) && py.hour(this.time) === 9 && py.minute(this.time) === 31)) {
              this.buyStock(stock);
            }
          }
        } else if (this._currCape === 0) {
          this.debug("Exiting due to no CAPE!");
          this.quit("CAPE ratio not supplied in data, exiting.");
        }
      } catch (e: any) {
        return null as any;
      }
    }
    if (!py.truthy(data.containsKey("CAPE"))) {
      return;
    }
    this._newLow = false;
    // Adds first four Cape Ratios to array c
    this._currCape = py.getItem(data, "CAPE").cape;
    if (this._counter < 4) {
      py.setItem(this._c, this._counter, this._currCape);
      this._counter += 1;
    } else {
      this._cCopy = this._c;
      this._cCopy = [...this._cCopy].sort((a: number, b: number) => a - b); // np.sort returns a sorted copy
      if (py.getItem(this._cCopy, 0) > this._currCape) {
        this._newLow = true;
      }
      py.setItem(this._c, this._counter2, this._currCape);
      this._counter2 += 1;
      if (this._counter2 === 4) {
        this._counter2 = 0;
      }
    }
    this.debug(py.add(py.add(py.add("Current Cape: ", py.str(this._currCape)), " on "), py.str(this.time)));
    if (this._newLow) {
      this.debug(py.add("New Low has been hit on ", py.str(this.time)));
    }
    return null as any; // Python falls through to None
  }

  // Buy this symbol
  buyStock(symbol: any) {
    const s = py.getItem(this.securities, symbol).holdings;
    if (py.getItem(this._macdDic, symbol).current.value > 0) {
      this.setHoldings(symbol, 1);
      this.debug(py.add(py.add(py.add(py.add(py.add(py.add(py.add(py.add(py.add("Purchasing: ", py.str(symbol)), "   MACD: "), py.str(py.getItem(this._macdDic, symbol))), "   RSI: "), py.str(py.getItem(this._rsiDic, symbol))), "   Price: "), py.str(py.round(py.getItem(this.securities, symbol).price, 2))), "   Quantity: "), py.str(s.quantity)));
    }
  }

  // Sell this symbol
  sellStock(symbol: any) {
    const s = py.getItem(this.securities, symbol).holdings;
    if ((s.quantity > 0 && py.getItem(this._macdDic, symbol).current.value < 0)) {
      this.liquidate(symbol);
      this.debug(py.add(py.add(py.add(py.add(py.add(py.add(py.add(py.add(py.add("Selling: ", py.str(symbol)), " at sell MACD: "), py.str(py.getItem(this._macdDic, symbol))), "   RSI: "), py.str(py.getItem(this._rsiDic, symbol))), "   Price: "), py.str(py.round(py.getItem(this.securities, symbol).price, 2))), "   Profit from sale: "), py.str(s.lastTradeProfit)));
    }
  }
}

export class Cape extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  // Return the URL string source of the file. This will be converted to a stream
  // <param name="config">Configuration object</param>
  // <param name="date">Date of this source file</param>
  // <param name="is_live_mode">true if we're in live mode, false for backtesting mode</param>
  // <returns>String URL of source file.</returns>
  getSource(config: any, date: any, isLiveMode: any) {
    return new SubscriptionDataSource("https://www.dropbox.com/s/ggt6blmib54q36e/CAPE.csv?dl=1", SubscriptionTransportMedium.RemoteFile);
  }

  // <returns>BaseData type set by Subscription Method.</returns>
  // <param name="config">Config.</param>
  // <param name="line">Line.</param>
  // <param name="date">Date.</param>
  // <param name="is_live_mode">true if we're in live mode, false for backtesting mode</param>
  reader(config: any, line: any, date: any, isLiveMode: any) {
    let data: any;
    if (!((py.truthy(line.trim()) && py.truthy(py.isdigit(py.getItem(line, 0)))))) {
      return null as any;
    }
    // New Nifty object
    const index = new Cape();
    index.symbol = config.symbol;
    try {
      data = line.split(",");
      // Dates must be in the format YYYY-MM-DD. If your data source does not have this format, you must use
      // DateTime.parse_exact() and explicitly declare the format your data source has.
      index.time = py.strptime(data[0], "%Y-%m");
      index.cape = py.float(data[10]);
      index.value = data[10];
    } catch (e: any) {
      return null as any;
    }
    return index;
  }
}
