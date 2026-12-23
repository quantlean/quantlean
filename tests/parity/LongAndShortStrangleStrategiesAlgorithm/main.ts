// Port of Algorithm.Python/LongAndShortStrangleStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongAndShortStrangleStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class LongAndShortStrangleStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _shortStrangle: any;
  declare _strangle: any;

  expectedOrdersCount() {
    return 4;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let callContract: any;
    let putContract: any;
    let callContracts: any;
    let putContracts: any;
    const contracts = py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true);
    const groupedContracts = py.list(py.groupby(contracts, (x: any) => x.expiry)).map(([_, group]: any) => py.list(group));
    callContract = null;
    putContract = null;
    for (const group of py.iter(groupedContracts)) {
      callContracts = py.sorted(py.gen(group, (contract: any) => contract, (contract: any) => (contract.right === OptionRight.Call)), (x: any) => x.strike, true);
      putContracts = py.sorted(py.gen(group, (contract: any) => contract, (contract: any) => (contract.right === OptionRight.Put)), (x: any) => x.strike);
      if ((py.len(callContracts) > 0 && py.len(putContracts) > 0 && callContracts[0].strike > putContracts[0].strike)) {
        callContract = callContracts[0];
        putContract = putContracts[0];
        break;
      }
    }
    if ((callContract != null && putContract != null)) {
      this._strangle = OptionStrategies.strangle(optionSymbol, callContract.strike, putContract.strike, callContract.expiry);
      this._shortStrangle = OptionStrategies.shortStrangle(optionSymbol, callContract.strike, putContract.strike, callContract.expiry);
      this.buy(this._strangle, 2);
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
    this.buy(this._shortStrangle, 2);
  }
}
