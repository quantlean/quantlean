// Port of Algorithm.Python/CustomOptionAssignmentRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomOptionAssignmentRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionAssignmentRegressionAlgorithm } from '../OptionAssignmentRegressionAlgorithm/main';

export class CustomOptionAssignmentRegressionAlgorithm extends OptionAssignmentRegressionAlgorithm {
  initialize() {
    this.setSecurityInitializer(this.customSecurityInitializer.bind(this));
    super.initialize();
  }

  customSecurityInitializer(security: any) {
    if (py.truthy(Extensions.isOption(security.symbol.securityType))) {
      security.setOptionAssignmentModel(new PyCustomOptionAssignmentModel(0.1));
    }
  }

  onData(data: Slice): void {
    super.onData(data);
  }
}

export class PyCustomOptionAssignmentModel extends DefaultOptionAssignmentModel {
  constructor(requiredInTheMoneyPercent: any) {
    super(requiredInTheMoneyPercent);
  }

  getAssignment(parameters: OptionAssignmentParameters) {
    const result = super.getAssignment(parameters);
    result.tag = "Custom Option Assignment";
    return result;
  }
}
