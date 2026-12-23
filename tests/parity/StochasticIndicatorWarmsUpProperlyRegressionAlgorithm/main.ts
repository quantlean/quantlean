// Port of Algorithm.Python/StochasticIndicatorWarmsUpProperlyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StochasticIndicatorWarmsUpProperlyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class StochasticIndicatorWarmsUpProperlyRegressionAlgorithm extends QCAlgorithm {
  declare _rsi: any;
  declare _rsiHistory: any;
  declare _sto: any;
  declare _stoHistory: any;
  declare dailyConsolidator: any;
  declare dataPointsReceived: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2020, 1, 1); // monday = holiday..
    this.setEndDate(2020, 2, 1);
    this.setCash(100000);
    this.dataPointsReceived = false;
    this.spy = this.addEquity("SPY", Resolution.Hour).symbol;
    this.dailyConsolidator = new TradeBarConsolidator(py.timedelta({ days: 1 }));
    this._rsi = new RelativeStrengthIndex(14, MovingAverageType.Wilders);
    this._sto = new Stochastic("FIRST", 10, 3, 3);
    this.registerIndicator(this.spy, this._rsi, this.dailyConsolidator);
    this.registerIndicator(this.spy, this._sto, this.dailyConsolidator);
    // warm_up indicator
    this.warmUpIndicator(this.spy, this._rsi, py.timedelta({ days: 1 }));
    this.warmUpIndicator(this.spy, this._sto, py.timedelta({ days: 1 }));
    this._rsiHistory = new RelativeStrengthIndex(14, MovingAverageType.Wilders);
    this._stoHistory = new Stochastic("SECOND", 10, 3, 3);
    this.registerIndicator(this.spy, this._rsiHistory, this.dailyConsolidator);
    this.registerIndicator(this.spy, this._stoHistory, this.dailyConsolidator);
    // history warm up
    const history = this.history(TradeBar, this.spy, Math.max(this._rsiHistory.warmUpPeriod, this._stoHistory.warmUpPeriod), Resolution.Daily);
    for (const bar of py.iter(history)) {
      this._rsiHistory.update(bar.endTime, bar.close);
      if (this._rsiHistory.samples === 1) {
        continue;
      }
      this._stoHistory.update(bar);
    }
    const indicators = [this._rsi, this._sto, this._rsiHistory, this._stoHistory];
    for (const indicator of indicators) {
      if (!indicator.isReady) {
        throw Object.assign(new Error(`${indicator.name} should be ready, but it is not. Number of samples: ${indicator.samples}`), { name: "AssertionError" });
      }
    }
  }

  onData(data: Slice) {
    if (this.isWarmingUp) {
      return;
    }
    if (py.truthy(data.containsKey(this.spy))) {
      this.dataPointsReceived = true;
      if (!py.eq(this._rsi.current.value, this._rsiHistory.current.value)) {
        throw Object.assign(new Error(`Values of indicators differ: ${this._rsi.name}: ${this._rsi.current.value} | ${this._rsiHistory.name}: ${this._rsiHistory.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(this._sto.stochK.current.value, this._stoHistory.stochK.current.value)) {
        throw Object.assign(new Error(`Stoch K values of indicators differ: ${this._sto.name}.StochK: ${this._sto.stochK.current.value} | ${this._stoHistory.name}.StochK: ${this._stoHistory.stochK.current.value}`), { name: "AssertionError" });
      }
      if (!py.eq(this._sto.stochD.current.value, this._stoHistory.stochD.current.value)) {
        throw Object.assign(new Error(`Stoch D values of indicators differ: ${this._sto.name}.StochD: ${this._sto.stochD.current.value} | ${this._stoHistory.name}.StochD: ${this._stoHistory.stochD.current.value}`), { name: "AssertionError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if (!this.dataPointsReceived) {
      throw Object.assign(new Error("No data points received"), { name: "AssertionError" });
    }
  }
}
