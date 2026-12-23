// Port of Algorithm.Python/RsiAlphaModelFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RsiAlphaModelFrameworkRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class RsiAlphaModelFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setAlpha(new RsiAlphaModel());
  }

  onEndOfAlgorithm(): void {
    let consolidatorCount: any;
    consolidatorCount = py.sum(py.list(this.subscriptionManager.subscriptions).map((s: any) => s.consolidators.count));
    if (consolidatorCount > 0) {
      throw Object.assign(new Error(`The number of consolidators should be zero. Actual: ${consolidatorCount}`), { name: "AssertionError" });
    }
  }
}
