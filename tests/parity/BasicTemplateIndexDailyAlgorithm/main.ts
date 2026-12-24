// Port of Algorithm.Python/BasicTemplateIndexDailyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateIndexDailyAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateIndexDailyAlgorithm extends QCAlgorithm {
  declare BarCounter: any;
  declare ExpectedBarCount: any;
  declare emaFast: any;
  declare emaSlow: any;
  declare spx: any;
  declare spxOption: any;

  initialize() {
    this.setStartDate(2021, 1, 1);
    this.setEndDate(2021, 1, 18);
    this.setCash(1000000);
    // Use indicator for signal; but it cannot be traded
    this.spx = this.addIndex("SPX", Resolution.Daily).symbol;
    // Trade on SPX ITM calls
    this.spxOption = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Call, 3200, py.datetime(2021, 1, 15));
    this.addIndexOptionContract(this.spxOption, Resolution.Daily);
    this.emaSlow = this.ema(this.spx, 80);
    this.emaFast = this.ema(this.spx, 200);
    this.ExpectedBarCount = 10;
    this.BarCounter = 0;
    this.settings.dailyPreciseEndTime = true;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.marketOrder(this.spxOption, 1);
    } else {
      this.liquidate();
    }
    // Count how many slices we receive with SPX data in them to assert later
    if (py.truthy(data.containsKey(this.spx))) {
      this.BarCounter = (this.BarCounter + 1);
    }
  }

  onEndOfAlgorithm() {
    let history: any;
    if (!py.eq(this.BarCounter, this.ExpectedBarCount)) {
      throw Object.assign(new Error(`Bar Count ${this.BarCounter} is not expected count of ${this.ExpectedBarCount}`), { name: "ValueError" });
    }
    for (const symbol of [this.spxOption, this.spx]) {
      history = this.history(symbol, 10);
      if (py.len(history) !== 10) {
        throw Object.assign(new Error(`Unexpected history count: ${py.len(history)}`), { name: "ValueError" });
      }
      if (py.any(py.gen(py.list(history).map((row: any) => row.endTime), (x: any) => x, (x: any) => (!py.eq(py.timeOfDay(x), new TimeSpan(15, 15, 0)))))) {
        throw Object.assign(new Error(`Unexpected history data time`), { name: "ValueError" });
      }
    }
  }
}
