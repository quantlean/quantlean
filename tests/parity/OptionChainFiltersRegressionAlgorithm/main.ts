// Port of Algorithm.Python/OptionChainFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainFiltersRegressionAlgorithm extends QCAlgorithm {
  declare _option: any;
  declare _traded: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const option = this.addOption("GOOG");
    this._option = option.symbol;
    // The same words select the universe and, below, narrow down the chains
    option.setFilter((universe: any) => universe.callsOnly().expiration(1, 10).strikes(-2, 2).outOfTheMoney());
    const chain = this.optionChain(this._option);
    if (chain.count === 0) {
      throw Object.assign(new Error("Expected a non empty option chain"), { name: "AssertionError" });
    }
    // The relative strikes filter needs the underlying price, chains built from universe data must carry it
    if (chain.underlying.price === 0) {
      throw Object.assign(new Error("Expected the chain to carry the underlying price"), { name: "AssertionError" });
    }
    const totalContracts = chain.count;
    const filtered = chain.callsOnly().expiration(1, 10).strikes(-2, 2);
    // GOOG closed at 748.54 on 2015-12-23 and the only expiration 1 to 10 days out is 2015-12-31,
    // so the two strikes below the spot and the two at or above it are 745, 747.5, 750 and 752.5
    this._assertContracts(filtered, OptionRight.Call, py.datetime(2015, 12, 31), [745, 747.5, 750, 752.5]);
    if (!py.eq(chain.count, totalContracts)) {
      throw Object.assign(new Error("Filters must not modify the source chain"), { name: "AssertionError" });
    }
    // Front month is the nearest expiration, 2015-12-24 itself
    this._assertContracts(chain.putsOnly().frontMonth(), OptionRight.Put, py.datetime(2015, 12, 24));
    // Standard contracts expire on the third Friday, weeklys do not
    const standards = chain.standardsOnly().frontMonth();
    if ((standards.count === 0 || py.any(py.gen(standards, (x: any) => !py.eq(x.expiry, py.datetime(2016, 1, 15)))))) {
      throw Object.assign(new Error("Expected the standard front month to expire on 2016-01-15"), { name: "AssertionError" });
    }
    const weeklys = chain.weeklysOnly();
    if ((weeklys.count === 0 || py.any(py.gen(weeklys, (x: any) => OptionSymbol.isStandard(x.symbol))))) {
      throw Object.assign(new Error("Expected only weekly contracts"), { name: "AssertionError" });
    }
    // Greeks filters use the greeks the chain carries
    const deltas = chain.delta(0.5, 0.6);
    const expectedDeltas = py.sum(py.gen(chain, (x: any) => 1, (x: any) => ((0.5 <= x.greeks.delta && x.greeks.delta <= 0.6))));
    if ((deltas.count === 0 || !py.eq(deltas.count, expectedDeltas) || py.any(py.gen(deltas, (x: any) => !((0.5 <= x.greeks.delta && x.greeks.delta <= 0.6)))))) {
      throw Object.assign(new Error("Delta filter mismatch"), { name: "AssertionError" });
    }
    // Moneyness filters split the strikes around the underlying price, ATM is the closest strike
    const price = chain.underlying.price;
    const otm = chain.otm();
    const itm = chain.itm();
    if ((otm.count === 0 || itm.count === 0 || !py.eq(((otm.count + itm.count) + chain.strikes([price]).count), chain.count) || py.any(py.gen(otm, (x: any) => (x.right === OptionRight.Call ? x.strike <= price : x.strike >= price))) || py.any(py.gen(itm, (x: any) => (x.right === OptionRight.Call ? x.strike >= price : x.strike <= price))))) {
      throw Object.assign(new Error("Out/in the money filters mismatch"), { name: "AssertionError" });
    }
    // By default the strikes on either side of the 748.54 close, 747.5 and 750, also reached within 2.5 points but not within 1;
    // a chain whose strikes start more than 2% above the close has no strike at the money
    const atm = chain.atm();
    if ((atm.count === 0 || !py.eq(atm.count, chain.strikes([747.5, 750]).count) || py.any(py.gen(atm, (x: any) => (x.strike !== 747.5 && x.strike !== 750))) || !py.eq(chain.atm(2.5).count, atm.count) || chain.atm(1).count !== 0 || chain.atm(0).count !== 0 || chain.strikesAbove((price + 20)).atm().count !== 0)) {
      throw Object.assign(new Error("Expected atm() to select the 747.5 and 750 strikes, atm(1) none"), { name: "AssertionError" });
    }
    // Strike sets and bounds are absolute, unlike the relative strikes(min, max)
    const strikes = chain.strikes([745, 750]);
    if ((strikes.count === 0 || py.any(py.gen(strikes, (x: any) => (x.strike !== 745 && x.strike !== 750))) || py.any(py.list(chain.strikesAbove(750).strikesBelow(755)).map((x: any) => x.strike !== 752.5)) || !py.eq(((chain.strikesAbove(price).count + chain.strikesBelow(price).count) + chain.strikes([price]).count), chain.count))) {
      throw Object.assign(new Error("Strike set or bound filters mismatch"), { name: "AssertionError" });
    }
    // Expiration sets and bounds, today's expiration and the farthest one
    const frontMonth = py.datetime(2015, 12, 24);
    const farthest = chain.farthestExpiration();
    const maxExpiry = py.max(py.gen(chain, (x: any) => x.expiry));
    if ((!py.eq(chain.expiration([frontMonth]).count, chain.frontMonth().count) || !py.eq(chain.zeroDte().count, chain.expiration(0, 0).count) || !py.eq((chain.expiringAfter(frontMonth).count + chain.frontMonth().count), chain.count) || chain.expiringBefore(frontMonth).count !== 0 || farthest.count === 0 || py.any(py.gen(farthest, (x: any) => !py.eq(x.expiry, maxExpiry))))) {
      throw Object.assign(new Error("Expiration set, bound, zero_dte() or farthest_expiration() filters mismatch"), { name: "AssertionError" });
    }
    // where() takes a predicate, like the universe filter does
    const highOpenInterest = py.list(chain).filter((x: any) => x.openInterest > 1000);
    if ((highOpenInterest.length === 0 || !py.eq(highOpenInterest.length, py.sum(py.gen(chain, (x: any) => 1, (x: any) => (x.openInterest > 1000)))))) {
      throw Object.assign(new Error("where() filter mismatch"), { name: "AssertionError" });
    }
    this._traded = false;
  }

  onData(slice: Slice) {
    if (this._traded) {
      return;
    }
    const chain = py.get(slice.optionChains, this._option);
    if (!chain) {
      return;
    }
    // The universe only selected the out of the money calls expiring 1 to 10 days out, two strikes around the
    // previous close: 750 and 752.5 on 2015-12-31. The chain filters agree with it
    if ((!py.eq(chain.callsOnly().expiration(1, 10).count, chain.count) || chain.putsOnly().count !== 0 || !py.eq(chain.strikes([750, 752.5]).count, chain.count) || !py.eq(chain.expiration([py.datetime(2015, 12, 31)]).count, chain.count))) {
      throw Object.assign(new Error("Slice chain filters disagree with the universe filter"), { name: "AssertionError" });
    }
    // On a calls only chain the moneyness filters are the strike bounds around the current price
    const price = chain.underlying.price;
    if ((!py.eq(chain.outOfTheMoney().count, chain.strikesAbove(price).count) || !py.eq(chain.inTheMoney().count, chain.strikesBelow(price).count) || !py.eq(((chain.outOfTheMoney().count + chain.inTheMoney().count) + chain.strikes([price]).count), chain.count))) {
      throw Object.assign(new Error("Slice chain moneyness filters mismatch"), { name: "AssertionError" });
    }
    if ((!py.eq(chain.expiringAfter(this.time).count, chain.count) || chain.expiringBefore(this.time).count !== 0 || chain.zeroDte().count !== 0 || !py.eq(chain.farthestExpiration().count, chain.count))) {
      throw Object.assign(new Error("Slice chain expiration filters mismatch"), { name: "AssertionError" });
    }
    // Buy the call at the first strike at or above the underlying price
    const contract = py.next(py.list(chain.strikes(0, 0)), null);
    if (contract != null) {
      this.marketOrder(contract.symbol, 1);
      this._traded = true;
    }
  }

  onEndOfAlgorithm() {
    if (!this._traded) {
      throw Object.assign(new Error("Expected to trade a contract selected from the slice option chain"), { name: "AssertionError" });
    }
  }

  _assertContracts(chain: any, right: any, expiry: any, strikes: any = null) {
    if ((chain.count === 0 || py.any(py.gen(chain, (x: any) => (!py.eq(x.right, right) || !py.eq(x.expiry, expiry)))))) {
      throw Object.assign(new Error(`Expected only ${right} contracts expiring on ${py.fmt(expiry, "%Y-%m-%d")}`), { name: "AssertionError" });
    }
    if ((strikes != null && !py.eq(py.sorted(py.gen(chain, (x: any) => x.strike), null), strikes))) {
      throw Object.assign(new Error(`Unexpected strikes: ${py.list(chain).map((x: any) => x.strike)}`), { name: "AssertionError" });
    }
  }
}
