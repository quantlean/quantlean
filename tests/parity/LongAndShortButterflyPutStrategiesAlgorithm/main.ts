// Port of Algorithm.Python/LongAndShortButterflyPutStrategiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongAndShortButterflyPutStrategiesAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionStrategyFactoryMethodsBaseAlgorithm } from '../_lib/OptionStrategyFactoryMethodsBaseAlgorithm';

export class LongAndShortButterflyPutStrategiesAlgorithm extends OptionStrategyFactoryMethodsBaseAlgorithm {
  declare _butterflyPut: any;
  declare _shortButterflyPut: any;

  expectedOrdersCount() {
    return 6;
  }

  tradeStrategy(chain: OptionChain, optionSymbol: QCSymbol) {
    let contracts: any;
    let strikes: any;
    let atmStrike: any;
    let spread: any;
    let itmStrike: any;
    let otmStrike: any;
    const putContracts = py.gen(chain, (contract: any) => contract, (contract: any) => (contract.right === OptionRight.Put));
    for (const [expiry, group] of py.groupby(putContracts, (x: any) => x.expiry)) {
      contracts = py.list(group);
      if (py.len(contracts) < 3) {
        continue;
      }
      strikes = py.sorted(py.list(contracts).map((contract: any) => contract.strike), null);
      atmStrike = py.minBy(strikes, (strike: any) => py.abs((strike - chain.underlying.price)));
      spread = Math.min((atmStrike - strikes[0]), (py.at(strikes, -1) - atmStrike));
      itmStrike = (atmStrike + spread);
      otmStrike = (atmStrike - spread);
      if ((py.contains(strikes, otmStrike) && py.contains(strikes, itmStrike))) {
        this._butterflyPut = OptionStrategies.butterflyPut(optionSymbol, itmStrike, atmStrike, otmStrike, expiry);
        this._shortButterflyPut = OptionStrategies.shortButterflyPut(optionSymbol, itmStrike, atmStrike, otmStrike, expiry);
        this.buy(this._butterflyPut, 2);
        return;
      }
    }
  }

  assertStrategyPositionGroup(positionGroup: IPositionGroup, optionSymbol: QCSymbol) {
    const positions = py.list(positionGroup.positions);
    if (py.len(positions) !== 3) {
      throw Object.assign(new Error(`Expected position group to have 3 positions. Actual: ${py.len(positions)}`), { name: "AssertionError" });
    }
    const higherStrike = py.max(py.gen(this._butterflyPut.optionLegs, (leg: any) => leg.strike));
    const higherStrikePosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Put && py.eq(position.symbol.id.strikePrice, higherStrike)))), null);
    if ((!higherStrikePosition || higherStrikePosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected higher strike position quantity to be 2. Actual: ${higherStrikePosition.quantity}`), { name: "AssertionError" });
    }
    const lowerStrike = py.min(py.gen(this._butterflyPut.optionLegs, (leg: any) => leg.strike));
    const lowerStrikePosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Put && py.eq(position.symbol.id.strikePrice, lowerStrike)))), null);
    if ((!lowerStrikePosition || lowerStrikePosition.quantity !== 2)) {
      throw Object.assign(new Error(`Expected lower strike position quantity to be 2. Actual: ${lowerStrikePosition.quantity}`), { name: "AssertionError" });
    }
    const middleStrike = py.list(this._butterflyPut.optionLegs).filter((leg: any) => (leg.strike < higherStrike && leg.strike > lowerStrike)).map((leg: any) => leg.strike)[0];
    const middleStrikePosition = py.next(py.gen(positions, (position: any) => position, (position: any) => ((position.symbol.id.optionRight === OptionRight.Put && py.eq(position.symbol.id.strikePrice, middleStrike)))), null);
    if ((!middleStrikePosition || !py.eq(middleStrikePosition.quantity, -4))) {
      throw Object.assign(new Error(`Expected middle strike position quantity to be -4. Actual: ${middleStrikePosition.quantity}`), { name: "AssertionError" });
    }
  }

  liquidateStrategy() {
    this.buy(this._shortButterflyPut, 2);
  }
}
