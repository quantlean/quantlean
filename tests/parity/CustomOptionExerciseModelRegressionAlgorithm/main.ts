// Port of Algorithm.Python/CustomOptionExerciseModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomOptionExerciseModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionAssignmentRegressionAlgorithm } from '../OptionAssignmentRegressionAlgorithm/main';

export class CustomOptionExerciseModelRegressionAlgorithm extends OptionAssignmentRegressionAlgorithm {
  initialize() {
    this.setSecurityInitializer(this.customSecurityInitializer.bind(this));
    super.initialize();
  }

  customSecurityInitializer(security: any) {
    if (py.truthy(Extensions.isOption(security.symbol.securityType))) {
      security.setOptionExerciseModel(new CustomExerciseModel());
    }
  }

  onData(data: Slice): void {
    super.onData(data);
  }
}

export class CustomExerciseModel extends DefaultExerciseModel {
  optionExercise(option: Option, order: OptionExerciseOrder) {
    const orderEvent = new OrderEvent(order.id, option.symbol, Extensions.convertToUtc(option.localTime, option.exchange.timeZone), OrderStatus.Filled, Extensions.getOrderDirection(order.quantity), 0.0, order.quantity, OrderFee.Zero, "Tag");
    orderEvent.isAssignment = false;
    return [orderEvent];
  }
}
