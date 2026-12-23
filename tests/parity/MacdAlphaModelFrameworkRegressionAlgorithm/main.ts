// Port of Algorithm.Python/MacdAlphaModelFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MacdAlphaModelFrameworkRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class MacdAlphaModelFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setAlpha(new MacdAlphaModel());
  }

  onEndOfAlgorithm(): void {
    let expected: any;
    expected = 4;
    if (!py.eq(this.insights.totalCount, expected)) {
      throw Object.assign(new Error(`The total number of insights should be ${expected}. Actual: ${this.insights.totalCount}`), { name: "AssertionError" });
    }
  }
}
