// Port of Algorithm.Python/UniverseOnlyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UniverseOnlyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class UniverseOnlyRegressionAlgorithm extends QCAlgorithm {
  declare selectionDone: any;

  initialize() {
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2020, 12, 12);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    // Add universe without a security added
    this.addUniverse(this.universe.etf("GDVD", this.universeSettings, this.filterUniverse.bind(this)));
    this.selectionDone = false;
  }

  filterUniverse(constituents: Iterable<ETFConstituentUniverse>) {
    this.selectionDone = true;
    return py.list(constituents).map((x: any) => x.symbol);
  }

  onEndOfAlgorithm() {
    if (!this.selectionDone) {
      throw Object.assign(new Error("Universe selection was not performed"), { name: "AssertionError" });
    }
  }
}
