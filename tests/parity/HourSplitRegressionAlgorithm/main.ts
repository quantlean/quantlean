// Port of Algorithm.Python/HourSplitRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/HourSplitRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class HourSplitRegressionAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  initialize() {
    this.setStartDate(2014, 6, 6);
    this.setEndDate(2014, 6, 9);
    this.setCash(100000);
    this.setBenchmark((x: any) => 0);
    this._symbol = this.addEquity("AAPL", Resolution.Hour).symbol;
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
