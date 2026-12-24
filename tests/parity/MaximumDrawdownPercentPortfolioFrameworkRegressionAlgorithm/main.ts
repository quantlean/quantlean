// Port of Algorithm.Python/MaximumDrawdownPercentPortfolioFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MaximumDrawdownPercentPortfolioFrameworkRegressionAlgorithm.cs.
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class MaximumDrawdownPercentPortfolioFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setUniverseSelection(new ManualUniverseSelectionModel(QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)));
    // define risk management model as a composite of several risk management models
    this.setRiskManagement(new CompositeRiskManagementModel(new MaximumDrawdownPercentPortfolio(0.01), new MaximumDrawdownPercentPortfolio(0.015, true)));
  }
}
