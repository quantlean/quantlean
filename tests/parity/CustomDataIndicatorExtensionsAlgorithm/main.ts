// Port of Algorithm.Python/CustomDataIndicatorExtensionsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomDataIndicatorExtensionsAlgorithm.cs. py2ts: manual
// The C# original is the reference (tests/regression/native-reference.json); where the Python twin diverges from it, this port follows the C#:
// its own CustomData type (prices scaled by 1/10000, Value = Close), indicators registered on the custom data symbols and
// the trading logic run once per custom data point, as the C# OnData(CustomData) handler is (the Python twin reuses the
// HistoryAlgorithm data type and a slice handler).
import * as py from '../_prelude/py';

export class CustomDataIndicatorExtensionsAlgorithm extends QCAlgorithm {
  declare _ibm: QCSymbol;
  declare _spy: QCSymbol;
  declare _smaIBM: SimpleMovingAverage;
  declare _smaSPY: SimpleMovingAverage;
  declare _ratio: any;

  // Initialize the data and resolution you require for your strategy
  initialize() {
    this.setStartDate(2014, 1, 1);
    this.setEndDate(2018, 1, 1);
    this.setCash(25000);
    // Define the symbol and "type" of our generic data
    this._ibm = this.addData(CustomData, "IBM", Resolution.Daily).symbol;
    this._spy = this.addData(CustomData, "SPY", Resolution.Daily).symbol;
    // Set up default Indicators, these are just 'identities' of the closing price
    this._smaIBM = this.sma(this._ibm, 1);
    this._smaSPY = this.sma(this._spy, 1);
    // This will create a new indicator whose value is smaSPY / smaIBM
    this._ratio = IndicatorExtensions.over(this._smaSPY, this._smaIBM);
  }

  // OnData(CustomData) in the C# original: called once per custom data point
  onData(slice: Slice) {
    for (const _point of py.iter(slice.get(CustomData))) {
      // Wait for all indicators to fully initialize
      if (this._smaIBM.isReady && this._smaSPY.isReady && this._ratio.isReady) {
        if (!this.portfolio.invested && this._ratio.current.value > 1) {
          this.marketOrder(this._ibm, 100);
        } else if (this._ratio.current.value < 1) {
          this.liquidate();
        }
        // plot all indicators
        this.plotIndicator("SMA", this._smaIBM, this._smaSPY);
        this.plotIndicator("Ratio", this._ratio);
      }
    }
  }
}

/** The C# CustomData: the daily equity file read as custom data, prices scaled by 1/10000, a one day period. */
export class CustomData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties

  getSource(config: any, date: any, isLive: any) {
    const zipFileName = LeanData.generateZipFileName(config.symbol, date, config.resolution, config.tickType);
    const source = Globals.DataFolder + "/equity/usa/" + Resolution[config.resolution].toLowerCase() + "/" + zipFileName; // enums map back to their names
    return new SubscriptionDataSource(source);
  }

  reader(config: any, line: any, date: any, isLive: any) {
    const csv = line.split(",");
    const scaleFactor = 1 / 10000;
    const custom = new CustomData();
    custom.symbol = config.symbol;
    custom.time = py.strptime(csv[0], "%Y%m%d %H:%M");
    custom.endTime = py.add(custom.time, py.timedelta({ days: 1 })); // EndTime = Time + Period (one day)
    custom.open = py.float(csv[1]) * scaleFactor;
    custom.high = py.float(csv[2]) * scaleFactor;
    custom.low = py.float(csv[3]) * scaleFactor;
    custom.close = py.float(csv[4]) * scaleFactor;
    custom.value = py.float(csv[4]) * scaleFactor;
    return custom;
  }
}
