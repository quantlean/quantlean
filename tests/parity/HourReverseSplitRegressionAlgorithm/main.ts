// Port of Algorithm.Python/HourReverseSplitRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/HourReverseSplitRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class HourReverseSplitRegressionAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  initialize() {
    this.setStartDate(2013, 11, 7);
    this.setEndDate(2013, 11, 8);
    this.setCash(100000);
    this.setBenchmark((x: any) => 0);
    this._symbol = this.addEquity("VXX.1", Resolution.Hour).symbol;
  }

  onData(slice: Slice) {
    if (slice.bars.count === 0) {
      return;
    }
    if ((!this.portfolio.invested && py.eq(py.dateOf(this.time), py.dateOf(this.endDate)))) {
      this.buy(this._symbol, 1);
    }
  }
}
