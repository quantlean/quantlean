// Port of Algorithm.Python/IronCondorStrategyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IronCondorStrategyAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class IronCondorStrategyAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _ironCondor: any;

  expectedOrdersCount() {
    return 8;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let contracts: any;
    let putContracts: any;
    let longPutStrike: any;
    let shortPutStrike: any;
    let callContracts: any;
    let shortCallStrike: any;
    let longCallStrike: any;
    for (const [expiry, group] of py.groupby(chain, (x: any) => x.expiry)) {
      contracts = py.sorted(group, (x: any) => x.strike);
      if (py.len(contracts) < 4) {
        continue;
      }
      putContracts = py.list(contracts).filter((x: any) => x.right === OptionRight.Put).map((x: any) => x);
      if (py.len(putContracts) < 2) {
        continue;
      }
      longPutStrike = putContracts[0].strike;
      shortPutStrike = putContracts[1].strike;
      callContracts = py.list(contracts).filter((x: any) => (x.right === OptionRight.Call && x.strike > shortPutStrike)).map((x: any) => x);
      if (py.len(callContracts) < 2) {
        continue;
      }
      shortCallStrike = callContracts[0].strike;
      longCallStrike = callContracts[1].strike;
      this._ironCondor = OptionStrategies.ironCondor(optionSymbol, longPutStrike, shortPutStrike, shortCallStrike, longCallStrike, expiry);
      this.buy(this._ironCondor, 2);
      return;
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 4) {
      throw Object.assign(new Error(`Expected position group to have 4 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const orderedStrikes = py.sorted(py.gen(this._ironCondor.optionLegs, (leg: any) => leg.strike), null);
    const longPutStrike = orderedStrikes[0];
    const longPutPosition = py.next(py.gen(positionGroup.positions, (x: any) => x, (x: any) => ((x.symbol.id.optionRight === OptionRight.Put && py.eq(x.symbol.id.strikePrice, longPutStrike)))), null);
    if ((!longPutPosition || longPutPosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected long put position quantity to be 2. Actual: ${longPutPosition.quantity}`), { name: "AssertionError" });
    }
    const shortPutStrike = orderedStrikes[1];
    const shortPutPosition = py.next(py.gen(positionGroup.positions, (x: any) => x, (x: any) => ((x.symbol.id.optionRight === OptionRight.Put && py.eq(x.symbol.id.strikePrice, shortPutStrike)))), null);
    if ((!shortPutPosition || !py.eq(shortPutPosition.quantity, -2))) {
      throw Object.assign(new Error(`Expected short put position quantity to be -2. Actual: ${shortPutPosition.quantity}`), { name: "AssertionError" });
    }
    const shortCallStrike = orderedStrikes[2];
    const shortCallPosition = py.next(py.gen(positionGroup.positions, (x: any) => x, (x: any) => ((x.symbol.id.optionRight === OptionRight.Call && py.eq(x.symbol.id.strikePrice, shortCallStrike)))), null);
    if ((!shortCallPosition || !py.eq(shortCallPosition.quantity, -2))) {
      throw Object.assign(new Error(`Expected short call position quantity to be -2. Actual: ${shortCallPosition.quantity}`), { name: "AssertionError" });
    }
    const longCallStrike = orderedStrikes[3];
    const longCallPosition = py.next(py.gen(positionGroup.positions, (x: any) => x, (x: any) => ((x.symbol.id.optionRight === OptionRight.Call && py.eq(x.symbol.id.strikePrice, longCallStrike)))), null);
    if ((!longCallPosition || longCallPosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected long call position quantity to be 2. Actual: ${longCallPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.sell(this._ironCondor, 2);
  }
}
