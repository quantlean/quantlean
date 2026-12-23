// Port of Algorithm.Python/SetHoldingsLiquidateExistingHoldingsMultipleTargetsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SetHoldingsLiquidateExistingHoldingsMultipleTargetsRegressionAlgorithm.cs.
import { SetHoldingsMultipleTargetsRegressionAlgorithm } from '../SetHoldingsMultipleTargetsRegressionAlgorithm/main';

export class SetHoldingsLiquidateExistingHoldingsMultipleTargetsRegressionAlgorithm extends SetHoldingsMultipleTargetsRegressionAlgorithm {
  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings([new PortfolioTarget(this._spy, 0.8), new PortfolioTarget(this._ibm, 0.2)], true);
    }
  }
}
