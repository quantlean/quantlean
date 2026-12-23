// Port of Algorithm.Python/CoarseFineAsyncUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CoarseFineAsyncUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CoarseFineAsyncUniverseRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    let threwException: any;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.universeSettings.asynchronous = true;
    threwException = false;
    try {
      this.addUniverse(this.coarseSelectionFunction.bind(this), this.fineSelectionFunction.bind(this));
    } catch (e: any) {
      threwException = true;
    }
    if (!py.truthy(threwException)) {
      throw Object.assign(new Error("Expected exception to be thrown for AddUniverse"), { name: "ValueError" });
    }
    this.setUniverseSelection(new FineFundamentalUniverseSelectionModel(this.coarseSelectionFunction.bind(this), this.fineSelectionFunction.bind(this)));
  }

  coarseSelectionFunction(coarse: any) {
    return [];
  }

  fineSelectionFunction(fine: any) {
    return [];
  }
}
