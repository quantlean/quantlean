// Port of Algorithm.Python/CoveredAndProtectiveCallStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CoveredAndProtectiveCallStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class CoveredAndProtectiveCallStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _coveredCall: any;
  declare _protectiveCall: any;

  expectedOrdersCount() {
    return 4;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    const contracts = py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true);
    if (py.len(contracts) === 0) {
      return;
    }
    const contract = contracts[0];
    if (contract !== null) {
      this._coveredCall = OptionStrategies.coveredCall(optionSymbol, contract.strike, contract.expiry);
      this._protectiveCall = OptionStrategies.protectiveCall(optionSymbol, contract.strike, contract.expiry);
      this.buy(this._coveredCall, 2);
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 2) {
      throw Object.assign(new Error(`Expected position group to have 2 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const optionPosition = py.list(positions).filter((position: any) => position.symbol.securityType === SecurityType.Option).map((position: any) => position)[0];
    if (optionPosition.symbol.id.optionRight !== OptionRight.Call) {
      throw Object.assign(new Error(`Expected option position to be a call. Actual: ${optionPosition.symbol.id.optionRight}`), { name: "AssertionError" });
    }
    const underlyingPosition = py.list(positions).filter((position: any) => position.symbol.securityType === SecurityType.Equity).map((position: any) => position)[0];
    const expectedOptionPositionQuantity = -2;
    const expectedUnderlyingPositionQuantity = (2 * py.getItem(this.securities, optionSymbol).symbolProperties.contractMultiplier);
    if (!py.eq(optionPosition.quantity, expectedOptionPositionQuantity)) {
      throw Object.assign(new Error(`Expected option position quantity to be ${expectedOptionPositionQuantity}. Actual: ${optionPosition.quantity}`), { name: "AssertionError" });
    }
    if (!py.eq(underlyingPosition.quantity, expectedUnderlyingPositionQuantity)) {
      throw Object.assign(new Error(`Expected underlying position quantity to be ${expectedUnderlyingPositionQuantity}. Actual: ${underlyingPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.buy(this._protectiveCall, 2);
  }
}
