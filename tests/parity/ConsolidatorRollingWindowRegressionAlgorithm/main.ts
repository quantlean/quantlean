// Port of Algorithm.Python/ConsolidatorRollingWindowRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidatorRollingWindowRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ConsolidatorRollingWindowRegressionAlgorithm extends QCAlgorithm {
  declare _consolidationCount: any;
  declare _consolidator: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.addEquity("SPY", Resolution.Minute);
    this._consolidationCount = 0;
    this._consolidator = new TradeBarConsolidator(py.timedelta({ minutes: 10 }));
    this._consolidator.dataConsolidated.add(this._onDataConsolidated.bind(this));
    this.subscriptionManager.addConsolidator("SPY", this._consolidator);
  }

  _onDataConsolidated(sender: any, bar: any) {
    let previous: any;
    this._consolidationCount += 1;
    if (!py.eq(this._consolidator.current, py.getItem(this._consolidator, 0))) {
      throw Object.assign(new Error("Expected current to be the same as window[0]"), { name: "AssertionError" });
    }
    // consolidator[0] must always match the bar just fired
    const currentBar = py.getItem(this._consolidator, 0);
    if (!py.eq(currentBar.time, bar.time)) {
      throw Object.assign(new Error(`Expected consolidator[0].time == ${py.str(bar.time)} but was ${py.str(currentBar.time)}`), { name: "AssertionError" });
    }
    if (!py.eq(currentBar.value, bar.close)) {
      throw Object.assign(new Error(`Expected consolidator[0].value == ${bar.close} but was ${currentBar.value}`), { name: "AssertionError" });
    }
    // After the second consolidation the previous bar must be at index 1
    if (this._consolidator.window.count >= 2) {
      previous = py.getItem(this._consolidator, 1);
      if (!py.eq(this._consolidator.previous, py.getItem(this._consolidator, 1))) {
        throw Object.assign(new Error("Expected previous to be the same as window[1]"), { name: "AssertionError" });
      }
      if (previous.time >= bar.time) {
        throw Object.assign(new Error(`consolidator[1].time (${py.str(previous.time)}) should be earlier than consolidator[0].time (${py.str(bar.time)})`), { name: "AssertionError" });
      }
      if (previous.value <= 0) {
        throw Object.assign(new Error("consolidator[1].value should be greater than zero"), { name: "AssertionError" });
      }
    }
  }

  onData(data: Slice) {}

  onEndOfAlgorithm() {
    if (this._consolidationCount === 0) {
      throw Object.assign(new Error("Expected at least one consolidation but got zero"), { name: "AssertionError" });
    }
    // Default window size is 2, it must be full
    if (this._consolidator.window.count !== 2) {
      throw Object.assign(new Error(`Expected window count of 2 but was ${this._consolidator.window.count}`), { name: "AssertionError" });
    }
  }
}
