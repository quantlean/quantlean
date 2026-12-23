// Port of Algorithm.Python/IndexOptionChainFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionChainFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionChainFiltersRegressionAlgorithm extends QCAlgorithm {
  FIRST_DAY: any = py.datetime(2021, 1, 4);
  STANDARD_EXPIRY: any = py.datetime(2021, 1, 15);
  declare _spx: any;
  declare _spxChainSeen: any;
  declare _spxw: any;
  declare _traded: any;
  declare _zeroDteSeen: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 8);
    this.setCash(1000000);
    // Standard SPX contracts: the out of the money ones with strikes below 4000
    const spx = this.addIndexOption("SPX");
    spx.setFilter((universe: any) => universe.outOfTheMoney().strikesBelow(4000));
    this._spx = spx.symbol;
    // Weekly SPXW contracts: the 3700 strike of the expirations after the first day
    const spxw = this.addIndexOption("SPX", "SPXW");
    spxw.setFilter((universe: any) => universe.strikes([3700]).expiringAfter(this.FIRST_DAY));
    this._spxw = spxw.symbol;
    this._spxChainSeen = false;
    this._zeroDteSeen = false;
    this._traded = false;
    // The latest universe data, from 2020-12-31, lists the 3200, 3700, 3800 and 4250 calls and the 3200 and 4200 puts
    // expiring on 2021-01-15, with the index at 3766.63: the same filters narrow the chain down
    const chain = this.optionChain(this._spx);
    if ((chain.count !== 6 || chain.underlying.price !== 3766.63)) {
      throw Object.assign(new Error(`Expected the 6 SPX contracts at 3766.63 but got ${chain.count} at ${chain.underlying.price}`), { name: "AssertionError" });
    }
    this._assertContracts(chain.outOfTheMoney(), "out_of_the_money()", [[3800, OptionRight.Call], [4250, OptionRight.Call], [3200, OptionRight.Put]]);
    this._assertContracts(chain.inTheMoney(), "in_the_money()", [[3200, OptionRight.Call], [3700, OptionRight.Call], [4200, OptionRight.Put]]);
    // The strikes on either side of 3766.63 are 3700 and 3800, both listed as calls only; 50 points reach 3800, 25 none
    this._assertContracts(chain.atTheMoney(), "at_the_money()", [[3700, OptionRight.Call], [3800, OptionRight.Call]]);
    this._assertContracts(chain.atTheMoney(50), "at_the_money(50)", [[3800, OptionRight.Call]]);
    this._assertContracts(chain.atTheMoney(25), "at_the_money(25)", []);
    this._assertContracts(chain.atTheMoney(0), "at_the_money(0)", []);
    this._assertContracts(chain.strikesAbove(3700).strikesBelow(4250), "strikes_above(3700).strikes_below(4250)", [[3800, OptionRight.Call], [4200, OptionRight.Put]]);
    this._assertContracts(chain.strikes([3200, 4250]), "strikes([3200, 4250])", [[3200, OptionRight.Call], [4250, OptionRight.Call], [3200, OptionRight.Put]]);
    this._assertContracts(chain.outOfTheMoney().strikesBelow(4000), "the SPX universe filter", [[3800, OptionRight.Call], [3200, OptionRight.Put]]);
    if ((!py.eq(chain.expiration([this.STANDARD_EXPIRY]).count, chain.count) || !py.eq(chain.farthestExpiration().count, chain.count) || chain.expiringAfter(this.STANDARD_EXPIRY).count !== 0 || chain.expiringBefore(this.STANDARD_EXPIRY).count !== 0 || chain.zeroDte().count !== 0)) {
      throw Object.assign(new Error("Expected every SPX contract to expire on 2021-01-15"), { name: "AssertionError" });
    }
  }

  onData(slice: Slice) {
    let contract: any;
    const spxChain = py.get(slice.optionChains, this._spx);
    if (spxChain) {
      this._spxChainSeen = true;
      // The universe selected the out of the money contracts below 4000: the 3800 call and the 3200 put.
      // The index stays between those strikes, so the chain filter agrees with the universe filter
      this._assertContracts(spxChain, "the SPX slice chain", [[3800, OptionRight.Call], [3200, OptionRight.Put]]);
      if (!py.eq(spxChain.outOfTheMoney().count, spxChain.count)) {
        throw Object.assign(new Error("Expected the SPX slice chain to be out of the money"), { name: "AssertionError" });
      }
      this._assertMoneyness(spxChain);
    }
    const chain = py.get(slice.optionChains, this._spxw);
    if (!chain) {
      return;
    }
    // The universe selected the 3700 strike of the expirations after the first day: 2021-01-06 and 2021-01-08
    if ((chain.count === 0 || !py.eq(chain.strikes([3700]).count, chain.count) || !py.eq(chain.expiringAfter(this.FIRST_DAY).count, chain.count) || !py.eq(chain.expiringBefore(py.datetime(2021, 1, 9)).count, chain.count))) {
      throw Object.assign(new Error("The SPXW slice chain disagrees with the universe filter"), { name: "AssertionError" });
    }
    this._assertMoneyness(chain);
    const zeroDte = chain.zeroDte();
    if (py.any(py.gen(zeroDte, (x: any) => !py.eq(py.dateOf(x.expiry), py.dateOf(this.time))))) {
      throw Object.assign(new Error("zero_dte() selected contracts not expiring today"), { name: "AssertionError" });
    }
    this._zeroDteSeen = this._zeroDteSeen || (zeroDte.count > 0);
    const farthest = chain.farthestExpiration();
    const maxExpiry = py.max(py.gen(chain, (x: any) => x.expiry));
    if ((farthest.count === 0 || py.any(py.gen(farthest, (x: any) => !py.eq(x.expiry, maxExpiry))))) {
      throw Object.assign(new Error("farthest_expiration() mismatch"), { name: "AssertionError" });
    }
    // Buy the 3700 call of the nearest expiration after today
    if (!this._traded) {
      contract = py.next(py.list(chain.callsOnly().expiringAfter(this.time).frontMonth()), null);
      if (contract != null) {
        this.marketOrder(contract.symbol, 1);
        this._traded = true;
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._spxChainSeen || !this._zeroDteSeen || !this._traded)) {
      throw Object.assign(new Error(`Expected the SPX chain (${this._spxChainSeen}), a 0DTE SPXW contract (${this._zeroDteSeen}) and a trade (${this._traded})`), { name: "AssertionError" });
    }
  }

  /** The moneyness filters partition the chain around the current index price, and match the strike bounds for a single right */
  _assertMoneyness(chain: any) {
    const price = chain.underlying.price;
    const otm = chain.outOfTheMoney();
    const itm = chain.inTheMoney();
    if ((!py.eq(((otm.count + itm.count) + chain.strikes([price]).count), chain.count) || py.any(py.gen(otm, (x: any) => (x.right === OptionRight.Call ? x.strike <= price : x.strike >= price))) || py.any(py.gen(itm, (x: any) => (x.right === OptionRight.Call ? x.strike >= price : x.strike <= price))) || !py.eq(chain.callsOnly().outOfTheMoney().count, chain.callsOnly().strikesAbove(price).count) || !py.eq(chain.putsOnly().outOfTheMoney().count, chain.putsOnly().strikesBelow(price).count))) {
      throw Object.assign(new Error(`Moneyness filters mismatch at ${price}`), { name: "AssertionError" });
    }
  }

  _assertContracts(chain: any, filterName: any, expected: any) {
    const key = (contract: any) => [py.float(py.getItem(contract, 0)), py.getItem(contract, 1) === OptionRight.Put];
    const actual = py.sorted(py.gen(chain, (x: any) => [x.strike, x.right]), key);
    expected = py.sorted(expected, key);
    if (!py.eq(py.list(actual).map((x: any) => key(x)), py.list(expected).map((x: any) => key(x)))) {
      throw Object.assign(new Error(`${filterName}: expected ${expected} but got ${actual}`), { name: "AssertionError" });
    }
  }
}
