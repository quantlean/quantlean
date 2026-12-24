// Port of Algorithm.Python/BybitCustomDataCryptoRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BybitCustomDataCryptoRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BybitCustomDataCryptoRegressionAlgorithm extends QCAlgorithm {
  declare _btcUsdt: any;
  declare _fast: any;
  declare _slow: any;

  initialize() {
    this.setStartDate(2022, 12, 13);
    this.setEndDate(2022, 12, 13);
    this.setAccountCurrency("USDT");
    this.setCash(100000);
    this.setBrokerageModel(BrokerageName.Bybit, AccountType.Cash);
    const symbol = this.addCrypto("BTCUSDT").symbol;
    this._btcUsdt = this.addData(CustomCryptoData, symbol, Resolution.Minute).symbol;
    // create two moving averages
    this._fast = this.ema(this._btcUsdt, 30, Resolution.Minute);
    this._slow = this.ema(this._btcUsdt, 60, Resolution.Minute);
  }

  onData(data: Slice) {
    if (!this._slow.isReady) {
      return;
    }
    if (this._fast.current.value > this._slow.current.value) {
      if (this.transactions.ordersCount === 0) {
        this.buy(this._btcUsdt, 1);
      }
    } else if (this.transactions.ordersCount === 1) {
      this.liquidate(this._btcUsdt);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(`${py.str(this.time)} ${orderEvent}`);
  }
}

export class CustomCryptoData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean) {
    const tickTypeString = Extensions.tickTypeToLower(config.tickType);
    const formattedDate = py.strftime(date, "%Y%m%d");
    const source = py.pathJoin(Globals.DataFolder, "crypto", "bybit", "minute", config.symbol.value.toLowerCase(), `${py.str(formattedDate)}_${tickTypeString}.zip`);
    return new SubscriptionDataSource(source, SubscriptionTransportMedium.LocalFile, FileFormat.Csv);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean) {
    const csv = line.split(",");
    const data = new CustomCryptoData();
    data.symbol = config.symbol;
    const dataDatetime = py.add(py.datetime.combine(py.dateOf(date), new TimeSpan(0, 0, 0)), py.timedelta({ milliseconds: py.int(csv[0]) }));
    data.time = Extensions.convertTo(dataDatetime, config.dataTimeZone, config.exchangeTimeZone);
    data.endTime = py.add(data.time, py.timedelta({ minutes: 1 }));
    data.open = py.float(csv[1]);
    data.high = py.float(csv[2]);
    data.low = py.float(csv[3]);
    data.close = py.float(csv[4]);
    data.volume = py.float(csv[5]);
    data.value = py.float(csv[4]);
    return data;
  }
}
