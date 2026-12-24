// Port of Algorithm.Python/FutureOptionChainFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionChainFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionChainFiltersRegressionAlgorithm extends QCAlgorithm {
  MARCH_EXPIRY: any = py.datetime(2020, 3, 20);
  SELECTED_STRIKES: any = [3200, 3210, 3220, 3230, 3240, 3250];
  declare _chainSeen: any;
  declare _es: any;
  declare _traded: any;

  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 6);
    this.setCash(1000000);
    // The March 2020 future, by its expiration date
    const es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME);
    es.setFilter((universe: any) => universe.expiration([this.MARCH_EXPIRY]));
    this._es = es.symbol;
    // Its options: the out of the money contracts within three strikes of the future price
    this.addFutureOption(this._es, (universe: any) => universe.strikes(-3, 3).outOfTheMoney());
    this._chainSeen = false;
    this._traded = false;
    // The option chain of the March future from the universe data: one expiration, the future at 3223.75
    const chain = this.optionChain(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, this.MARCH_EXPIRY));
    if ((chain.count === 0 || chain.underlying.price !== 3223.75 || chain.symbol.securityType !== SecurityType.FutureOption)) {
      throw Object.assign(new Error(`Expected the March ES option chain at 3223.75 but got ${chain.count} contracts at ${chain.underlying.price}`), { name: "AssertionError" });
    }
    // Strikes are 10 points apart around the money: three each side of 3223.75 are 3200 to 3250
    this._assertStrikes(chain.strikes(-3, 3).outOfTheMoney().callsOnly(), "strikes(-3, 3).out_of_the_money().calls_only()", [3230, 3240, 3250]);
    this._assertStrikes(chain.strikes(-3, 3).outOfTheMoney().putsOnly(), "strikes(-3, 3).out_of_the_money().puts_only()", [3200, 3210, 3220]);
    // Only the put is listed at 3310
    this._assertStrikes(chain.strikesAbove(3300).strikesBelow(3320), "strikes_above(3300).strikes_below(3320)", [3310]);
    this._assertStrikes(chain.strikesAbove(3300).strikesBelow(3320).callsOnly(), "strikes_above(3300).strikes_below(3320).calls_only()", []);
    // The strikes on either side of 3223.75 are 3220 and 3230; within 5 points only 3220
    this._assertStrikes(chain.atTheMoney(), "at_the_money()", [3220, 3220, 3230, 3230]);
    this._assertStrikes(chain.atTheMoney(5), "at_the_money(5)", [3220, 3220]);
    if ((chain.atTheMoney(0).count !== 0 || !py.eq(chain.expiration([this.MARCH_EXPIRY]).count, chain.count) || !py.eq(chain.farthestExpiration().count, chain.count) || chain.expiringAfter(this.MARCH_EXPIRY).count !== 0 || chain.zeroDte().count !== 0 || !py.eq(chain.standardsOnly().count, chain.count) || chain.weeklysOnly().count !== 0)) {
      throw Object.assign(new Error("Expiration or contract type filters mismatch on the March ES option chain"), { name: "AssertionError" });
    }
  }

  onData(slice: Slice) {
    let price: any;
    let otm: any;
    let itm: any;
    let calls: any;
    for (const chain of py.values(slice.optionChains)) {
      if (!py.eq(py.dateOf(chain.symbol.underlying.id.date), py.dateOf(this.MARCH_EXPIRY))) {
        throw Object.assign(new Error(`Unexpected option chain for ${chain.symbol.underlying}`), { name: "AssertionError" });
      }
      this._chainSeen = true;
      // The universe selected the out of the money contracts within three strikes of the previous close: 3200 to 3250
      if ((chain.count === 0 || !py.eq(chain.strikes(this.SELECTED_STRIKES).count, chain.count) || !py.eq(chain.expiration([this.MARCH_EXPIRY]).count, chain.count))) {
        throw Object.assign(new Error(`The option chain disagrees with the universe filter: ${py.list(chain).map((x: any) => x.symbol.value)}`), { name: "AssertionError" });
      }
      // The moneyness filters partition the chain around the current future price, and match the strike bounds for a single right
      price = chain.underlying.price;
      otm = chain.outOfTheMoney();
      itm = chain.inTheMoney();
      if ((!py.eq(((otm.count + itm.count) + chain.strikes([price]).count), chain.count) || py.any(py.gen(otm, (x: any) => (x.right === OptionRight.Call ? x.strike <= price : x.strike >= price))) || py.any(py.gen(itm, (x: any) => (x.right === OptionRight.Call ? x.strike >= price : x.strike <= price))) || !py.eq(chain.callsOnly().outOfTheMoney().count, chain.callsOnly().strikesAbove(price).count) || !py.eq(chain.putsOnly().outOfTheMoney().count, chain.putsOnly().strikesBelow(price).count))) {
        throw Object.assign(new Error(`Moneyness filters mismatch at ${price}`), { name: "AssertionError" });
      }
      // Buy the out of the money call closest to the future price
      if (!this._traded) {
        calls = py.sorted(otm.callsOnly(), (x: any) => x.strike);
        if (py.truthy(calls)) {
          this.marketOrder(calls[0].symbol, 1);
          this._traded = true;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._chainSeen || !this._traded)) {
      throw Object.assign(new Error(`Expected the March ES option chain (${this._chainSeen}) and a trade (${this._traded})`), { name: "AssertionError" });
    }
  }

  _assertStrikes(chain: any, filterName: any, expected: any) {
    const actual = py.sorted(py.gen(chain, (x: any) => py.float(x.strike)), null);
    if (!py.eq(actual, py.sorted(py.gen(expected, (x: any) => py.float(x)), null))) {
      throw Object.assign(new Error(`${filterName}: expected strikes ${expected} but got ${actual}`), { name: "AssertionError" });
    }
  }
}
