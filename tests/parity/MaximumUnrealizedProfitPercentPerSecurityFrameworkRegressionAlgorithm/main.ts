// Port of Algorithm.Python/MaximumUnrealizedProfitPercentPerSecurityFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MaximumUnrealizedProfitPercentPerSecurityFrameworkRegressionAlgorithm.cs.
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class MaximumUnrealizedProfitPercentPerSecurityFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setUniverseSelection(new ManualUniverseSelectionModel(QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)));
    this.setRiskManagement(new MaximumUnrealizedProfitPercentPerSecurity(0.004));
  }
}
