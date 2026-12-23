// Port of Algorithm.Python/LongAndShortStraddleStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongAndShortStraddleStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class LongAndShortStraddleStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _shortStraddle: any;
  declare _straddle: any;

  expectedOrdersCount() {
    return 4;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let contracts: any;
    let contract: any;
    contracts = py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true);
    const groupedContracts = py.list(py.groupby(contracts, (x: any) => [x.strike, x.expiry])).map(([_, group]: any) => py.list(group));
    const filteredGroupedContracts = py.gen(groupedContracts, (group: any) => group, (group: any) => ((py.any(py.gen(group, (contract: any) => contract.right === OptionRight.Call)) && py.any(py.gen(group, (contract: any) => contract.right === OptionRight.Put)))));
    contracts = py.next(filteredGroupedContracts, []);
    if (py.len(contracts) === 0) {
      return;
    }
    contract = contracts[0];
    if (contract != null) {
      this._straddle = OptionStrategies.straddle(optionSymbol, contract.strike, contract.expiry);
      this._shortStraddle = OptionStrategies.shortStraddle(optionSymbol, contract.strike, contract.expiry);
      this.buy(this._straddle, 2);
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 2) {
      throw Object.assign(new Error(`Expected position group to have 2 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const callPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => (position.symbol.id.optionRight === OptionRight.Call)), null);
    if (callPosition == null) {
      throw Object.assign(new Error("Expected position group to have a call position"), { name: "AssertionError" });
    }
    const putPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => (position.symbol.id.optionRight === OptionRight.Put)), null);
    if (putPosition == null) {
      throw Object.assign(new Error("Expected position group to have a put position"), { name: "AssertionError" });
    }
    const expectedCallPositionQuantity = 2;
    const expectedPutPositionQuantity = 2;
    if (!py.eq(callPosition.quantity, expectedCallPositionQuantity)) {
      throw Object.assign(new Error(`Expected call position quantity to be ${expectedCallPositionQuantity}. Actual: ${callPosition.quantity}`), { name: "AssertionError" });
    }
    if (!py.eq(putPosition.quantity, expectedPutPositionQuantity)) {
      throw Object.assign(new Error(`Expected put position quantity to be ${expectedPutPositionQuantity}. Actual: ${putPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.buy(this._shortStraddle, 2);
  }
}
