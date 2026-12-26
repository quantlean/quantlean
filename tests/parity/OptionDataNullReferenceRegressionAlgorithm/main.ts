// Port of Algorithm.Python/OptionDataNullReferenceRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionDataNullReferenceRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionDataNullReferenceRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2016, 12, 1);
    this.setEndDate(2017, 1, 1);
    this.setCash(500000);
    this.addEquity("DUST");
    const option = this.addOption("DUST");
    option.setFilter(this.universeFunc.bind(this));
  }

  universeFunc(universe: any) {
    return universe.includeWeeklys().strikes(-1, +1).expiration(py.timedelta({ days: 25 }), py.timedelta({ days: 100 }));
  }
}
