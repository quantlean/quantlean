// Port of Algorithm.Python/EmaCrossAlphaModelFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/EmaCrossAlphaModelFrameworkRegressionAlgorithm.cs.
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class EmaCrossAlphaModelFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setAlpha(new EmaCrossAlphaModel());
  }

  onEndOfAlgorithm(): void {}
}
