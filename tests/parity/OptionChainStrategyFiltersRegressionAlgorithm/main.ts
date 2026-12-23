// Port of Algorithm.Python/OptionChainStrategyFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainStrategyFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainStrategyFiltersRegressionAlgorithm extends QCAlgorithm {
  declare _option: any;
  declare _traded: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const option = this.addOption("GOOG");
    this._option = option.symbol;
    // The universe selects the straddle legs, the same filter picks them again from the slice chain below
    option.setFilter((universe: any) => universe.straddle(7));
    const chain = this.optionChain(this._option);
    const expiry = py.datetime(2015, 12, 31);
    // GOOG closed at 748.54 on 2015-12-23, the first expiry at least 7 days out is 2015-12-31 and the ATM strike is 747.50
    this._assertLegs(chain.straddle(7), expiry, [[OptionRight.Call, 747.5], [OptionRight.Put, 747.5]]);
    // Iron condor: near legs 5 away from the spot, far legs 10 away
    this._assertLegs(chain.ironCondor(7, 5, 10), expiry, [[OptionRight.Call, 752.5], [OptionRight.Call, 757.5], [OptionRight.Put, 737.5], [OptionRight.Put, 742.5]]);
    // Single contract and vertical spread pickers
    this._assertLegs(chain.nakedPut(7, -5), expiry, [[OptionRight.Put, 742.5]]);
    this._assertLegs(chain.callSpread(7, 5), expiry, [[OptionRight.Call, 742.5], [OptionRight.Call, 752.5]]);
    // Calendar spread: same strike, expiries at least 7 and 14 days out
    const calendar = chain.callCalendarSpread(0, 7, 14);
    if ((calendar.count !== 2 || py.any(py.gen(calendar, (x: any) => (x.right !== OptionRight.Call || x.strike !== 747.5))) || !py.eq(py.sorted(py.gen(calendar, (x: any) => x.expiry), null), [expiry, py.datetime(2016, 1, 8)]))) {
      throw Object.assign(new Error(`Unexpected calendar spread legs: ${py.list(calendar).map((x: any) => x.symbol.value)}`), { name: "AssertionError" });
    }
    // No match selects nothing instead of raising
    if (chain.straddle(1000).count !== 0) {
      throw Object.assign(new Error("Expected no legs for an expiry out of the chain"), { name: "AssertionError" });
    }
    // Invalid arguments are rejected like the universe filters do
    try {
      chain.strangle(7, -5, 5);
      throw Object.assign(new Error("Expected strangle() to reject a negative call strike distance"), { name: "AssertionError" });
    } catch (e: any) {
    }
    this._traded = false;
  }

  onData(slice: Slice) {
    let leg: any;
    if (this._traded) {
      return;
    }
    const chain = py.get(slice.optionChains, this._option);
    if (!chain) {
      return;
    }
    // The same filter that selected the universe picks the legs from the slice chain
    const legs = chain.straddle(7);
    if (legs.count === 2) {
      leg = py.next(py.list(legs));
      this.buy(OptionStrategies.straddle(this._option, leg.strike, leg.expiry), 1);
      this._traded = true;
    }
  }

  onEndOfAlgorithm() {
    if (!this._traded) {
      throw Object.assign(new Error("Expected to trade the straddle selected from the slice option chain"), { name: "AssertionError" });
    }
  }

  _assertLegs(legs: any, expiry: any, expected: any) {
    const actual = py.sorted(py.gen(legs, (x: any) => [x.right, x.strike]), null);
    if ((py.any(py.gen(legs, (x: any) => !py.eq(x.expiry, expiry))) || !py.eq(actual, py.sorted(expected, null)))) {
      throw Object.assign(new Error(`Unexpected legs: ${py.list(legs).map((x: any) => x.symbol.value)}`), { name: "AssertionError" });
    }
  }
}
