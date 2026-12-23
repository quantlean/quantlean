// Port of Algorithm.Python/SetCustomSettlementModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SetCustomSettlementModelRegressionAlgorithm.cs.
import { CustomSettlementModel, CustomSettlementModelRegressionAlgorithm } from '../_lib/CustomSettlementModelRegressionAlgorithm';

export class SetCustomSettlementModelRegressionAlgorithm extends CustomSettlementModelRegressionAlgorithm {
  setSettlementModel(security: any) {
    security.setSettlementModel(new CustomSettlementModel());
  }
}
