// Port of Algorithm.Python/ConsolidateHourBarsIntoDailyBarsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidateHourBarsIntoDailyBarsRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ConsolidateHourBarsIntoDailyBarsRegressionAlgorithm extends QCAlgorithm {
  declare _indicatorsCompared: any;
  declare _rsi: any;
  declare _rsiTimedelta: any;
  declare _values: any;
  declare count: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2020, 5, 1);
    this.setEndDate(2020, 6, 5);
    this.spy = this.addEquity("SPY", Resolution.Hour).symbol;
    // We will use these two indicators to check that the daily consolidated bars equal
    // the ones returned from the database. We use this specific type of indicator as
    // it depends on its previous values. Thus, if at some point the bars received by
    // the indicators differ, so will their final values
    this._rsi = new RelativeStrengthIndex("First", 15, MovingAverageType.Wilders);
    this.registerIndicator(this.spy, this._rsi, Resolution.Daily, (bar: any) => ((bar.close + bar.open) / 2));
    // We won't register this indicator as we will update it manually at the end of the
    // month, so that we can compare the values of the indicator that received consolidated
    // bars and the values of this one
    this._rsiTimedelta = new RelativeStrengthIndex("Second", 15, MovingAverageType.Wilders);
    this._values = new Map<any, any>();
    this.count = 0;
    this._indicatorsCompared = false;
  }

  onData(data: Slice) {
    let history: any;
    let time: any;
    let average: any;
    if (this.isWarmingUp) {
      return;
    }
    if ((py.truthy(data.containsKey(this.spy)) && py.getItem(data, this.spy) !== null)) {
      if (py.eq(py.month(this.time), py.month(this.endDate))) {
        history = this.history(TradeBar, this.spy, this.count, Resolution.Daily);
        for (const bar of py.iter(history)) {
          time = py.strftime(bar.endTime, "%Y-%m-%d");
          average = ((bar.close + bar.open) / 2);
          this._rsiTimedelta.update(bar.endTime, average);
          if (!py.eq(this._rsiTimedelta.current.value, py.getItem(this._values, time))) {
            throw Object.assign(new Error(`Both ${this._rsi.name} and ${this._rsiTimedelta.name} should have the same values, but they differ. ${this._rsi.name}: ${py.getItem(this._values, time)} | ${this._rsiTimedelta.name}: ${this._rsiTimedelta.current.value}`), { name: "AssertionError" });
          }
        }
        this._indicatorsCompared = true;
        this.quit();
      } else {
        time = py.strftime(this.time, "%Y-%m-%d");
        py.setItem(this._values, time, this._rsi.current.value);
        // Since the symbol resolution is hour and the symbol is equity, we know the last bar received in a day will
        // be at the market close, this is 16h. We need to count how many daily bars were consolidated in order to know
        // how many we need to request from the history
        if (py.hour(this.time) === 16) {
          this.count += 1;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (!this._indicatorsCompared) {
      throw Object.assign(new Error(`Indicators ${this._rsi.name} and ${this._rsiTimedelta.name} should have been compared, but they were not. Please make sure the indicators are getting SPY data`), { name: "AssertionError" });
    }
  }
}
