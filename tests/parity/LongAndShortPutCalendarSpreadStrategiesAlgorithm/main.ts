// Port of Algorithm.Python/LongAndShortPutCalendarSpreadStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongAndShortPutCalendarSpreadStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class LongAndShortPutCalendarSpreadStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _farExpiration: any;
  declare _nearExpiration: any;
  declare _putCalendarSpread: any;
  declare _shortPutCalendarSpread: any;

  expectedOrdersCount() {
    return 4;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let contracts: any;
    const putContracts = py.sorted(py.gen(chain, (contract: any) => contract, (contract: any) => (contract.right === OptionRight.Put)), (x: any) => py.abs((x.strike - chain.underlying.value)));
    for (const [strike, group] of py.groupby(putContracts, (x: any) => x.strike)) {
      contracts = py.sorted(group, (x: any) => x.expiry);
      if (py.len(contracts) < 2) {
        continue;
      }
      this._nearExpiration = contracts[0].expiry;
      this._farExpiration = contracts[1].expiry;
      this._putCalendarSpread = OptionStrategies.putCalendarSpread(optionSymbol, strike, this._nearExpiration, this._farExpiration);
      this._shortPutCalendarSpread = OptionStrategies.shortPutCalendarSpread(optionSymbol, strike, this._nearExpiration, this._farExpiration);
      this.buy(this._putCalendarSpread, 2);
      return;
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 2) {
      throw Object.assign(new Error(`Expected position group to have 2 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const nearExpirationPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Put && py.eq(position.symbol.id.date, this._nearExpiration)))), null);
    if ((!nearExpirationPosition || !py.eq(nearExpirationPosition.quantity, -2))) {
      throw Object.assign(new Error(`Expected near expiration position to be -2. Actual: ${nearExpirationPosition.quantity}`), { name: "AssertionError" });
    }
    const farExpirationPosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Put && py.eq(position.symbol.id.date, this._farExpiration)))), null);
    if ((!farExpirationPosition || farExpirationPosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected far expiration position to be 2. Actual: ${farExpirationPosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.buy(this._shortPutCalendarSpread, 2);
  }
}
