// Port of Algorithm.Python/HistoryWithCustomDataSourceRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/HistoryWithCustomDataSourceRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
// py2ts: manual — pandas in the Python version; written by hand over py.list(history), see docs/08-parity-corpus.md
// TODO(py2ts) items: 8

export class HistoryWithCustomDataSourceRegressionAlgorithm extends QCAlgorithm {
  declare aapl: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 6);
    this.aapl = this.addData(CustomData, "AAPL", Resolution.Minute).symbol;
    this.spy = this.addData(CustomData, "SPY", Resolution.Minute).symbol;
  }

  onEndOfAlgorithm() {
    // Python compares the two DataFrames without the symbol level (droplevel); C# compares projections of the raw values
    const raw = (x: any) => [x.time.getTime(), x.value, x.close, x.open, x.high, x.low, x.volume];
    const aaplHistory = py.list<any>(this.history(CustomData, this.aapl, this.startDate, this.endDate, Resolution.Minute, false, false, undefined, DataNormalizationMode.Raw)).map(raw);
    const spyHistory = py.list<any>(this.history(CustomData, this.spy, this.startDate, this.endDate, Resolution.Minute, false, false, undefined, DataNormalizationMode.Raw)).map(raw);
    if (aaplHistory.length === 0 || spyHistory.length === 0) {
      throw Object.assign(new Error("At least one of the history results is empty"), { name: "AssertionError" });
    }
    // Check that both results contain the same data, since CustomData fetches AAPL data regardless of the symbol
    if (JSON.stringify(aaplHistory) !== JSON.stringify(spyHistory)) {
      throw Object.assign(new Error("Histories are not equal"), { name: "AssertionError" });
    }
  }

}

/** Custom data source for the regression test algorithm, which returns AAPL equity data regardless of the symbol requested. */
export class CustomData extends JsData {
  [key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)
  getSource(config: any, date: any, isLiveMode: any) {
    return new TradeBar().getSource(new SubscriptionDataConfig(config, CustomData, QCSymbol.create("AAPL", SecurityType.Equity, config.market)), date, isLiveMode);
  }

  reader(config: any, line: any, date: any, isLiveMode: any) {
    const tradeBar = TradeBar.parseEquity(config, line, date);
    const data = new CustomData();
    data.symbol = config.symbol;
    data.time = tradeBar.time;
    data.value = tradeBar.value;
    data.close = tradeBar.close;
    data.open = tradeBar.open;
    data.high = tradeBar.high;
    data.low = tradeBar.low;
    data.volume = tradeBar.volume;
    return data;
  }
}
