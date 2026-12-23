// Port of Algorithm.Python/OnWarmupFinishedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OnWarmupFinishedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OnWarmupFinishedRegressionAlgorithm extends QCAlgorithm {
  declare _onWarmupFinished: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.addEquity("SPY", Resolution.Minute);
    this.setWarmUp(py.timedelta({ days: 1 }));
    this._onWarmupFinished = 0;
  }

  onWarmupFinished() {
    this._onWarmupFinished += 1;
  }

  onEndOfAlgorithm() {
    if (this._onWarmupFinished !== 1) {
      throw Object.assign(new Error(`Unexpected OnWarmupFinished call count ${this._onWarmupFinished}`), { name: "AssertionError" });
    }
  }
}
