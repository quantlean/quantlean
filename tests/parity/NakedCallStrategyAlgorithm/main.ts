// Port of Algorithm.Python/NakedCallStrategyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/NakedCallStrategyAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class NakedCallStrategyAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _nakedCall: any;

  expectedOrdersCount() {
    return 2;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    const contracts = py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true);
    if (py.len(contracts) === 0) {
      return;
    }
    const contract = contracts[0];
    if (contract !== null) {
      this._nakedCall = OptionStrategies.nakedCall(optionSymbol, contract.strike, contract.expiry);
      this.buy(this._nakedCall, 2);
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 1) {
      throw Object.assign(new Error(`Expected position group to have 1 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const optionPosition = py.list(positions).filter((position: any) => position.symbol.securityType === SecurityType.Option).map((position: any) => position)[0];
    if (optionPosition.symbol.id.optionRight !== OptionRight.Call) {
      throw Object.assign(new Error(`Expected option position to be a call. Actual: ${optionPosition.symbol.id.optionRight}`), { name: "AssertionError" });
    }
    const expectedOptionPositionQuantity = -2;
    if (!py.eq(optionPosition.quantity, expectedOptionPositionQuantity)) {
      throw Object.assign(new Error(`Expected option position quantity to be ${expectedOptionPositionQuantity}. Actual: ${optionPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.sell(this._nakedCall, 2);
  }
}
