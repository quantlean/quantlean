// Port of Algorithm.Python/MaximumDrawdownPercentPerSecurityFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MaximumDrawdownPercentPerSecurityFrameworkRegressionAlgorithm.cs.
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class MaximumDrawdownPercentPerSecurityFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setUniverseSelection(new ManualUniverseSelectionModel(QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)));
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.004));
  }
}
