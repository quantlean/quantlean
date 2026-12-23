// Port of Algorithm.Python/TrailingStopRiskFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TrailingStopRiskFrameworkRegressionAlgorithm.cs.
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

/** Show example of how to use the TrailingStopRiskManagementModel */
export class TrailingStopRiskFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)]));
    this.setRiskManagement(new TrailingStopRiskManagementModel(0.01));
  }
}
