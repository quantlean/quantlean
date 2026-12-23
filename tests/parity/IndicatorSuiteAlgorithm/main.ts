// Port of Algorithm.Python/IndicatorSuiteAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorSuiteAlgorithm.cs.
import * as py from '../_prelude/py';

/** Demonstration algorithm of popular indicators and plotting them. */
export class IndicatorSuiteAlgorithm extends QCAlgorithm {
  declare _symbol: any;
  declare _symbol2: any;
  declare customSymbol: any;
  declare indicators: any;
  declare maxCustom: any;
  declare minCustom: any;
  declare price: any;
  declare ratio: any;
  declare rsiCustom: any;
  declare selectorIndicators: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this._symbol = "SPY";
    this._symbol2 = "GOOG";
    this.customSymbol = "IBM";
    this.price = 0.0;
    this.setStartDate(2013, 1, 1); // Set Start Date
    this.setEndDate(2014, 12, 31); // Set End Date
    this.setCash(25000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity(this._symbol, Resolution.Daily);
    this.addEquity(this._symbol2, Resolution.Daily);
    this.addData(CustomData, this.customSymbol, Resolution.Daily);
    // Set up default Indicators, these indicators are defined on the Value property of incoming data (except ATR and AROON which use the full TradeBar object)
    this.indicators = { BB: this.bb(this._symbol, 20, 1, MovingAverageType.Simple, Resolution.Daily), RSI: this.rsi(this._symbol, 14, MovingAverageType.Simple, Resolution.Daily), EMA: this.ema(this._symbol, 14, Resolution.Daily), SMA: this.sma(this._symbol, 14, Resolution.Daily), MACD: this.macd(this._symbol, 12, 26, 9, MovingAverageType.Simple, Resolution.Daily), MOM: this.mom(this._symbol, 20, Resolution.Daily), MOMP: this.momp(this._symbol, 20, Resolution.Daily), STD: this.std(this._symbol, 20, Resolution.Daily), MIN: this.min(this._symbol, 14, Resolution.Daily), MAX: this.max(this._symbol, 14, Resolution.Daily), ATR: this.atr(this._symbol, 14, MovingAverageType.Simple, Resolution.Daily), AROON: this.aroon(this._symbol, 20, Resolution.Daily), B: this.b(this._symbol, this._symbol2, 14) };
    // Here we're going to define indicators using 'selector' functions. These 'selector' functions will define what data gets sent into the indicator
    // These functions have a signature like the following: decimal Selector(BaseData base_data), and can be defined like: base_data => base_data.value
    // We'll define these 'selector' functions to select the Low value
    // 
    // For more information on 'anonymous functions' see: http:#en.wikipedia.org/wiki/Anonymous_function
    // https:#msdn.microsoft.com/en-us/library/bb397687.aspx
    // 
    this.selectorIndicators = { BB: this.bb(this._symbol, 20, 1, MovingAverageType.Simple, Resolution.Daily, Field.Low), RSI: this.rsi(this._symbol, 14, MovingAverageType.Simple, Resolution.Daily, Field.Low), EMA: this.ema(this._symbol, 14, Resolution.Daily, Field.Low), SMA: this.sma(this._symbol, 14, Resolution.Daily, Field.Low), MACD: this.macd(this._symbol, 12, 26, 9, MovingAverageType.Simple, Resolution.Daily, Field.Low), MOM: this.mom(this._symbol, 20, Resolution.Daily, Field.Low), MOMP: this.momp(this._symbol, 20, Resolution.Daily, Field.Low), STD: this.std(this._symbol, 20, Resolution.Daily, Field.Low), MIN: this.min(this._symbol, 14, Resolution.Daily, Field.High), MAX: this.max(this._symbol, 14, Resolution.Daily, Field.Low), ATR: this.atr(this._symbol, 14, MovingAverageType.Simple, Resolution.Daily, this.selectorDoubleTradeBar.bind(this)), AROON: this.aroon(this._symbol, 20, Resolution.Daily, this.selectorDoubleTradeBar.bind(this)) };
    // Custom Data Indicator:
    this.rsiCustom = this.rsi(this.customSymbol, 14, MovingAverageType.Simple, Resolution.Daily);
    this.minCustom = this.min(this.customSymbol, 14, Resolution.Daily);
    this.maxCustom = this.max(this.customSymbol, 14, Resolution.Daily);
    // in addition to defining indicators on a single security, you can also define 'composite' indicators.
    // these are indicators that require multiple inputs. the most common of which is a ratio.
    // suppose we seek the ratio of BTC to SPY, we could write the following:
    const spyClose = new Identity(this._symbol);
    const ibmClose = new Identity(this.customSymbol);
    // this will create a new indicator whose value is IBM/SPY
    this.ratio = IndicatorExtensions.over(ibmClose, spyClose);
    // we can also easily plot our indicators each time they update using the PlotIndicator function
    this.plotIndicator("Ratio", this.ratio);
    // The following methods will add multiple charts to the algorithm output.
    // Those charts' names will be used later to plot different series in a particular chart.
    // For more information on Lean Charting see: https://www.quantconnect.com/docs#Charting
    new Chart("BB");
    new Chart("STD");
    new Chart("ATR");
    new Chart("AROON");
    new Chart("MACD");
    new Chart("Averages");
    // Here we make use of the Schedule method to update the plots once per day at market close.
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.beforeMarketClose(this._symbol), this.updatePlots.bind(this));
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let quantity: any;
    if ((!(py.getItem(this.indicators, "BB").isReady) || !(py.getItem(this.indicators, "RSI").isReady))) {
      return;
    }
    if (!py.truthy(data.bars.containsKey(this._symbol))) {
      return;
    }
    this.price = py.getItem(data, this._symbol).close;
    if (!this.portfolio.holdStock) {
      quantity = py.int((this.portfolio.cash / this.price));
      this.order(this._symbol, quantity);
      this.debug(("Purchased SPY on " + py.strftime(this.time, "%Y-%m-%d")));
    }
  }

  updatePlots() {
    if ((!(py.getItem(this.indicators, "BB").isReady) || !(py.getItem(this.indicators, "STD").isReady))) {
      return;
    }
    // Plots can also be created just with this one line command.
    this.plot("RSI", py.getItem(this.indicators, "RSI"));
    // Custom data indicator
    this.plot("RSI-FB", this.rsiCustom);
    // Here we make use of the charts declared in the Initialize method, plotting multiple series
    // in each chart.
    this.plot("STD", "STD", py.getItem(this.indicators, "STD").current.value);
    this.plot("BB", "Price", this.price);
    this.plot("BB", "BollingerUpperBand", py.getItem(this.indicators, "BB").upperBand.current.value);
    this.plot("BB", "BollingerMiddleBand", py.getItem(this.indicators, "BB").middleBand.current.value);
    this.plot("BB", "BollingerLowerBand", py.getItem(this.indicators, "BB").lowerBand.current.value);
    this.plot("AROON", "Aroon", py.getItem(this.indicators, "AROON").current.value);
    this.plot("AROON", "AroonUp", py.getItem(this.indicators, "AROON").aroonUp.current.value);
    this.plot("AROON", "AroonDown", py.getItem(this.indicators, "AROON").aroonDown.current.value);
  }

  // The following Plot method calls are commented out because of the 10 series limit for backtests
  // self.plot('ATR', 'ATR', self.indicators['ATR'].current.value)
  // self.plot('ATR', 'ATRDoubleBar', self.selector_indicators['ATR'].current.value)
  // self.plot('Averages', 'SMA', self.indicators['SMA'].current.value)
  // self.plot('Averages', 'EMA', self.indicators['EMA'].current.value)
  // self.plot('MOM', self.indicators['MOM'].current.value)
  // self.plot('MOMP', self.indicators['MOMP'].current.value)
  // self.plot('MACD', 'MACD', self.indicators['MACD'].current.value)
  // self.plot('MACD', 'MACDSignal', self.indicators['MACD'].signal.current.value)
  selectorDoubleTradeBar(bar: any) {
    const tradeBar = new TradeBar();
    tradeBar.close = (2 * bar.close);
    tradeBar.dataType = bar.dataType;
    tradeBar.high = (2 * bar.high);
    tradeBar.low = (2 * bar.low);
    tradeBar.open = (2 * bar.open);
    tradeBar.symbol = bar.symbol;
    tradeBar.time = bar.time;
    tradeBar.value = (2 * bar.value);
    tradeBar.period = bar.period;
    return tradeBar;
  }
}

export class CustomData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLive: any) {
    const zipFileName = LeanData.generateZipFileName(config.symbol, date, config.resolution, config.tickType);
    const source = ((Globals.DataFolder + "/equity/usa/daily/") + zipFileName);
    return new SubscriptionDataSource(source);
  }

  reader(config: any, line: any, date: any, isLive: any) {
    if (line === null) {
      return null as any;
    }
    const customData = new CustomData();
    customData.symbol = config.symbol;
    const csv = line.split(",");
    customData.time = py.strptime(csv[0], "%Y%m%d %H:%M");
    customData.endTime = py.add(customData.time, py.timedelta({ days: 1 }));
    customData.value = (py.float(csv[1]) / 10000.0);
    return customData;
  }
}
