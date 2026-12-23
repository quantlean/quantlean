// Port of Algorithm.Python/RangeConsolidatorAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RangeConsolidatorAlgorithm.cs.
import * as py from '../_prelude/py';

export class RangeConsolidatorAlgorithm extends QCAlgorithm {
  declare _firstDataConsolidated: any;

  getResolution() {
    return Resolution.Daily;
  }

  getRange() {
    return 100;
  }

  initialize() {
    let rangeConsolidator: any;
    this.setStartAndEndDates();
    this.addEquity("SPY", this.getResolution());
    rangeConsolidator = this.createRangeConsolidator();
    rangeConsolidator.dataConsolidated.add(this.onDataConsolidated.bind(this));
    this._firstDataConsolidated = null;
    this.subscriptionManager.addConsolidator("SPY", rangeConsolidator);
  }

  setStartAndEndDates() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
  }

  onEndOfAlgorithm() {
    if (!this._firstDataConsolidated) {
      throw Object.assign(new Error("The consolidator should have consolidated at least one RangeBar, but it did not consolidated any one"), { name: "AssertionError" });
    }
  }

  createRangeConsolidator() {
    return new RangeConsolidator(this.getRange());
  }

  onDataConsolidated(sender: object, rangeBar: RangeBar): void {
    if (!this._firstDataConsolidated) {
      this._firstDataConsolidated = rangeBar;
    }
    if (!py.eq(py.round((rangeBar.high - rangeBar.low), 2), (this.getRange() * 0.01))) {
      throw Object.assign(new Error(`The difference between the High and Low for all RangeBar's should be ${(this.getRange() * 0.01)}, but for this RangeBar was ${py.round((rangeBar.low - rangeBar.high), 2)}`), { name: "AssertionError" });
    }
  }
}
