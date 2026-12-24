// Port of Algorithm.Python/OnWarmupFinishedNoWarmup.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OnWarmupFinishedNoWarmup.cs.

export class OnWarmupFinishedNoWarmup extends QCAlgorithm {
  declare _onWarmupFinished: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.addEquity("SPY", Resolution.Minute);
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
