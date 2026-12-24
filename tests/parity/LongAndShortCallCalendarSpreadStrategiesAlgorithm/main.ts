// Port of Algorithm.Python/LongAndShortCallCalendarSpreadStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongAndShortCallCalendarSpreadStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class LongAndShortCallCalendarSpreadStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _callCalendarSpread: any;
  declare _farExpiration: any;
  declare _nearExpiration: any;
  declare _shortCallCalendarSpread: any;

  expectedOrdersCount() {
    return 4;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let contracts: any;
    const callContracts = py.sorted(py.gen(chain, (contract: any) => contract, (contract: any) => (contract.right === OptionRight.Call)), (x: any) => py.abs((x.strike - chain.underlying.value)));
    for (const [strike, group] of py.groupby(callContracts, (x: any) => x.strike)) {
      contracts = py.sorted(group, (x: any) => x.expiry);
      if (py.len(contracts) < 2) {
        continue;
      }
      this._nearExpiration = contracts[0].expiry;
      this._farExpiration = contracts[1].expiry;
      this._callCalendarSpread = OptionStrategies.callCalendarSpread(optionSymbol, strike, this._nearExpiration, this._farExpiration);
      this._shortCallCalendarSpread = OptionStrategies.shortCallCalendarSpread(optionSymbol, strike, this._nearExpiration, this._farExpiration);
      this.buy(this._callCalendarSpread, 2);
      return;
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 2) {
      throw Object.assign(new Error(`Expected position group to have 2 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const nearExpirationPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Call && py.eq(position.symbol.id.date, this._nearExpiration)))), null);
    if ((!nearExpirationPosition || !py.eq(nearExpirationPosition.quantity, -2))) {
      throw Object.assign(new Error(`Expected near expiration position to be -2. Actual: ${nearExpirationPosition.quantity}`), { name: "AssertionError" });
    }
    const farExpirationPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Call && py.eq(position.symbol.id.date, this._farExpiration)))), null);
    if ((!farExpirationPosition || farExpirationPosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected far expiration position to be 2. Actual: ${farExpirationPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.buy(this._shortCallCalendarSpread, 2);
  }
}
