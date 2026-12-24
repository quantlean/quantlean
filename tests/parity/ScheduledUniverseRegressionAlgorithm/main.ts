// Port of Algorithm.Python/ScheduledUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ScheduledUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateAlgorithm extends QCAlgorithm {
  declare _selectionTime: any;
  declare _spy: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this._spy = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this._selectionTime = [py.datetime(2013, 10, 7, 1, 0, 0), py.datetime(2013, 10, 8, 1, 0, 0)];
    this.addUniverse(new ScheduledUniverse(this.dateRules.everyDay(), this.timeRules.at(1, 0), this.selectAssets.bind(this)));
  }

  selectAssets(time: any) {
    this.debug(`Universe selection called: ${Time}`);
    const expectedTime = this._selectionTime.shift();
    if (!py.eq(expectedTime, this.time)) {
      throw Object.assign(new Error(`Unexpected selection time ${py.str(this.time)} expected ${expectedTime}`), { name: "ValueError" });
    }
    return [this._spy];
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings(this._spy, 1);
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this._selectionTime) > 0) {
      throw Object.assign(new Error("Unexpected selection times"), { name: "ValueError" });
    }
  }
}
