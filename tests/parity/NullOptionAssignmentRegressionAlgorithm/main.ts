// Port of Algorithm.Python/NullOptionAssignmentRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NullOptionAssignmentRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionAssignmentRegressionAlgorithm } from '../OptionAssignmentRegressionAlgorithm/main';

export class NullOptionAssignmentRegressionAlgorithm extends OptionAssignmentRegressionAlgorithm {
  initialize() {
    this.setSecurityInitializer(this.customSecurityInitializer.bind(this));
    super.initialize();
  }

  onData(data: Slice): void {
    super.onData(data);
  }

  customSecurityInitializer(security: any) {
    if (py.truthy(Extensions.isOption(security.symbol.securityType))) {
      security.setOptionAssignmentModel(new NullOptionAssignmentModel());
    }
  }
}
