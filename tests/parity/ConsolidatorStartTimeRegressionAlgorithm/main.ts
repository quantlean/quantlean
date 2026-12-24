// Port of Algorithm.Python/ConsolidatorStartTimeRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidatorStartTimeRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ConsolidatorStartTimeRegressionAlgorithm extends QCAlgorithm {
  declare _expectedConsolidationTime: any;

  initialize() {
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 4);
    this.addEquity("SPY", Resolution.Minute);
    const consolidator = new TradeBarConsolidator(py.timedelta({ hours: 1 }), py.timedelta({ hours: 9, minutes: 30 }));
    consolidator.dataConsolidated.add(this.barHandler.bind(this));
    this.subscriptionManager.addConsolidator("SPY", consolidator);
    this._expectedConsolidationTime = py.deque([], null);
    this._expectedConsolidationTime.push(new TimeSpan(14, 30, 0));
    this._expectedConsolidationTime.push(new TimeSpan(13, 30, 0));
    this._expectedConsolidationTime.push(new TimeSpan(12, 30, 0));
    this._expectedConsolidationTime.push(new TimeSpan(11, 30, 0));
    this._expectedConsolidationTime.push(new TimeSpan(10, 30, 0));
    this._expectedConsolidationTime.push(new TimeSpan(9, 30, 0));
  }

  barHandler(_: any, bar: any) {
    if (!py.eq(this.time, bar.endTime)) {
      throw new RegressionTestException(`Unexpected consolidation time ${bar.time} != ${Time}!`);
    }
    this.debug(`${py.str(this.time)} - Consolidation`);
    const expected = this._expectedConsolidationTime.pop();
    if (!py.eq(py.timeOfDay(bar.time), expected)) {
      throw new RegressionTestException(`Unexpected consolidation time ${py.str(py.timeOfDay(bar.time))} != ${expected}!`);
    }
    if (!py.eq(bar.period, py.timedelta({ hours: 1 }))) {
      throw new RegressionTestException(`Unexpected consolidation period ${bar.period}!`);
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this._expectedConsolidationTime) > 0) {
      throw new RegressionTestException("Unexpected consolidation times!");
    }
  }
}
