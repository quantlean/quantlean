// Port of Algorithm.Python/HistoryTickRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/HistoryTickRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class HistoryTickRegressionAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  initialize() {
    let tradesCount: any;
    let quotesCount: any;
    this.setStartDate(2013, 10, 12);
    this.setEndDate(2013, 10, 13);
    this._symbol = this.addEquity("SPY", Resolution.Tick).symbol;
    tradesCount = 0;
    quotesCount = 0;
    for (const point of this.history(Tick, this._symbol, py.timedelta({ days: 1 }), Resolution.Tick)) {
      if (point.tickType === TickType.Trade) {
        tradesCount += 1;
      } else if (point.tickType === TickType.Quote) {
        quotesCount += 1;
      }
      if ((tradesCount > 0 && quotesCount > 0)) {
        break;
      }
    }
    if ((tradesCount === 0 || quotesCount === 0)) {
      throw Object.assign(new Error("Expected to find at least one tick of each type (quote and trade)"), { name: "AssertionError" });
    }
    this.quit();
  }
}
