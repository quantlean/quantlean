// Port of Algorithm.Python/HistoryAlgorithm.py — py2ts: manual (the pandas frames of the Python version are history enumerations here:
// a Slice per time step for symbol lists, a bar per row for typed single-symbol requests, a DataDictionary per time step for typed
// multi-symbol requests, flattened to one row per bar). Expected statistics: Algorithm.CSharp/HistoryAlgorithm.cs.
import * as py from '../_prelude/py';

export class HistoryAlgorithm extends QCAlgorithm {
  declare dailySma: SimpleMovingAverage;

  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    const spy = this.addEquity("SPY", Resolution.Daily).symbol;
    const IBM = this.addData(CustomDataEquity, "IBM", Resolution.Daily);
    // specifying the exchange will allow the history methods that accept a number of bars to return to work properly
    IBM.exchange = new EquityExchange();

    // we can get history in initialize to set up indicators and such
    this.dailySma = new SimpleMovingAverage(14);

    // get the last calendar year's worth of SPY data at the configured resolution (daily)
    let tradeBarHistory = py.list(this.history([py.getItem(this.securities, "SPY").symbol], py.timedelta({ days: 365 })));
    this.assertHistoryCount("History<TradeBar>([\"SPY\"], timedelta(365))", tradeBarHistory, 250);
    // get the last calendar day's worth of SPY data at the specified resolution
    tradeBarHistory = py.list(this.history(["SPY"], py.timedelta({ days: 1 }), Resolution.Minute));
    this.assertHistoryCount("History([\"SPY\"], timedelta(1), Resolution.MINUTE)", tradeBarHistory, 390);
    // get the last 14 bars of SPY at the configured resolution (daily)
    tradeBarHistory = py.list(this.history(["SPY"], 14));
    this.assertHistoryCount("History([\"SPY\"], 14)", tradeBarHistory, 14);
    // get the last 14 minute bars of SPY
    tradeBarHistory = py.list(this.history(["SPY"], 14, Resolution.Minute));
    this.assertHistoryCount("History([\"SPY\"], 14, Resolution.MINUTE)", tradeBarHistory, 14);

    // get the historical data from last current day to this current day in minute resolution
    // with Fill Forward and Extended Market options
    let intervalBarHistory = py.list(this.history(["SPY"], py.sub(this.time, py.timedelta({ days: 1 })), this.time, Resolution.Minute, true, true));
    this.assertHistoryCount("History([\"SPY\"], self.time - timedelta(1), self.time, Resolution.MINUTE, True, True)", intervalBarHistory, 960);
    // with Extended Market option
    intervalBarHistory = py.list(this.history(["SPY"], py.sub(this.time, py.timedelta({ days: 1 })), this.time, Resolution.Minute, false, true));
    this.assertHistoryCount("History([\"SPY\"], self.time - timedelta(1), self.time, Resolution.MINUTE, False, True)", intervalBarHistory, 919);
    // with Fill Forward option
    intervalBarHistory = py.list(this.history(["SPY"], py.sub(this.time, py.timedelta({ days: 1 })), this.time, Resolution.Minute, true, false));
    this.assertHistoryCount("History([\"SPY\"], self.time - timedelta(1), self.time, Resolution.MINUTE, True, False)", intervalBarHistory, 390);
    // plain
    intervalBarHistory = py.list(this.history(["SPY"], py.sub(this.time, py.timedelta({ days: 1 })), this.time, Resolution.Minute, false, false));
    this.assertHistoryCount("History([\"SPY\"], self.time - timedelta(1), self.time, Resolution.MINUTE, False, False)", intervalBarHistory, 390);

    // we can loop over the return value from these functions and we get TradeBars
    // we can use these TradeBars to initialize indicators or perform other math
    for (const slice of tradeBarHistory) {
      const tradeBar = py.getItem(slice.bars, spy);
      this.dailySma.update(tradeBar.endTime, tradeBar.close);
    }

    // get the last calendar year's worth of custom_data data at the configured resolution (daily)
    let customDataHistory = py.list(this.history(CustomDataEquity, "IBM", py.timedelta({ days: 365 })));
    this.assertHistoryCount("History(CustomDataEquity, \"IBM\", timedelta(365))", customDataHistory, 250);
    // get the last 10 bars of IBM at the configured resolution (daily)
    customDataHistory = py.list(this.history(CustomDataEquity, "IBM", 14));
    this.assertHistoryCount("History(CustomDataEquity, \"IBM\", 14)", customDataHistory, 14);

    // we can loop over the return values from these functions and we'll get Custom data
    // this can be used in much the same way as the trade_bar_history above
    this.dailySma.reset();
    for (const customData of customDataHistory) {
      this.dailySma.update(customData.endTime, customData.value);
    }

    // get the last 10 bars worth of Custom data for the specified symbols at the configured resolution (daily)
    let allCustomData = flatten(this.history(CustomDataEquity, py.keys(this.securities), 14));
    this.assertHistoryCount("History(CustomDataEquity, self.securities.keys(), 14)", allCustomData, 14 * 2);

    // NOTE: Using different resolutions requires that they are properly implemented in your data type. If your
    // custom data source has different resolutions, it would need to be implemented in the GetSource and
    // Reader methods properly.

    // get the last calendar year's worth of all custom_data data
    allCustomData = flatten(this.history(CustomDataEquity, py.keys(this.securities), py.timedelta({ days: 365 })));
    this.assertHistoryCount("History(CustomDataEquity, self.securities.keys(), timedelta(365))", allCustomData, 250 * 2);

    // we can also access the return value from the multiple symbol functions to request a single
    // symbol and then loop over it
    const singleSymbolCustom = allCustomData.filter((x: any) => py.eq(x.symbol.value, "IBM"));
    this.assertHistoryCount("all_custom_data.loc[\"IBM\"]", singleSymbolCustom, 250);
    const customDataSpyvalues = singleSymbolCustom.map((x: any) => x.value);
    this.assertHistoryCount("all_custom_data.loc[\"IBM\"][\"value\"]", customDataSpyvalues, 250);
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }

  assertHistoryCount(methodCall: string, history: any[], expected: number) {
    const count = history.length;
    if (count !== expected) {
      throw Object.assign(new Error(py.format("{} expected {}, but received {}", methodCall, expected, count)), { name: "AssertionError" });
    }
  }
}

/** History<T>(symbols, …) yields a DataDictionary<T> per time step: one row per bar, like the pandas frame */
function flatten<T>(history: Iterable<Lean.DataDictionary<T>>): T[] {
  const out: T[] = [];
  for (const step of py.iter(history)) {
    for (const value of py.iter(step.values)) out.push(value as T);
  }
  return out;
}

export class CustomDataEquity extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLive: any) {
    const zipFileName = LeanData.generateZipFileName(config.symbol, date, config.resolution, config.tickType);
    const source = Globals.DataFolder + "/equity/usa/daily/" + zipFileName;
    return new SubscriptionDataSource(source);
  }

  reader(config: any, line: any, date: any, isLive: any) {
    if (line === null) {
      return null as any;
    }
    const customData = new CustomDataEquity();
    customData.symbol = config.symbol;
    const csv = line.split(",");
    customData.time = py.strptime(csv[0], "%Y%m%d %H:%M");
    customData.endTime = py.add(customData.time, py.timedelta({ days: 1 }));
    customData.value = py.float(csv[1]);
    return customData;
  }
}
