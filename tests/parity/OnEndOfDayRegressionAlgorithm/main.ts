// Port of Algorithm.Python/OnEndOfDayRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OnEndOfDayRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Test algorithm verifying OnEndOfDay callbacks are called as expected. See GH issue 2865. */
export class OnEndOfDayRegressionAlgorithm extends QCAlgorithm {
  declare _bacSymbol: any;
  declare _ibmSymbol: any;
  declare _onEndOfDayBacCallCount: any;
  declare _onEndOfDayIbmCallCount: any;
  declare _onEndOfDaySpyCallCount: any;
  declare _spySymbol: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._spySymbol = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this._bacSymbol = QCSymbol.create("BAC", SecurityType.Equity, Market.USA);
    this._ibmSymbol = QCSymbol.create("IBM", SecurityType.Equity, Market.USA);
    this._onEndOfDaySpyCallCount = 0;
    this._onEndOfDayBacCallCount = 0;
    this._onEndOfDayIbmCallCount = 0;
    this.addUniverse("my_universe_name", this.selection.bind(this));
  }

  selection(time: any) {
    if (py.day(time) === 8) {
      return [this._spySymbol.value, this._ibmSymbol.value];
    }
    return [this._spySymbol.value];
  }

  /**
   * We expect it to be called on each day after the first selection process
   * happens and the algorithm has a security in it
   */
  onEndOfDay(symbol: QCSymbol) {
    if (py.eq(symbol, this._spySymbol)) {
      if (this._onEndOfDaySpyCallCount === 0) {
        this.setHoldings(this._spySymbol, 0.5);
        this.addEquity("BAC");
      }
      this._onEndOfDaySpyCallCount += 1;
    }
    if (py.eq(symbol, this._bacSymbol)) {
      if (this._onEndOfDayBacCallCount === 0) {
        this.setHoldings(this._bacSymbol, 0.5);
      }
      this._onEndOfDayBacCallCount += 1;
    }
    if (py.eq(symbol, this._ibmSymbol)) {
      this._onEndOfDayIbmCallCount += 1;
    }
    this.log(py.add(py.add(py.add(py.add(py.add(py.add(py.add("OnEndOfDay() called: ", py.str(this.utcTime)), ". SPY count "), py.str(this._onEndOfDaySpyCallCount)), ". BAC count "), py.str(this._onEndOfDayBacCallCount)), ". IBM count "), py.str(this._onEndOfDayIbmCallCount)));
  }

  /** Assert expected behavior */
  onEndOfAlgorithm() {
    if (this._onEndOfDaySpyCallCount !== 5) {
      throw Object.assign(new Error(py.add("OnEndOfDay(SPY) unexpected count call ", py.str(this._onEndOfDaySpyCallCount))), { name: "ValueError" });
    }
    if (this._onEndOfDayBacCallCount !== 4) {
      throw Object.assign(new Error(py.add("OnEndOfDay(BAC) unexpected count call ", py.str(this._onEndOfDayBacCallCount))), { name: "ValueError" });
    }
    if (this._onEndOfDayIbmCallCount !== 1) {
      throw Object.assign(new Error(py.add("OnEndOfDay(IBM) unexpected count call ", py.str(this._onEndOfDayIbmCallCount))), { name: "ValueError" });
    }
  }
}
