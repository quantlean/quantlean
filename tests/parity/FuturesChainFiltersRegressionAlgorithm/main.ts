// Port of Algorithm.Python/FuturesChainFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FuturesChainFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FuturesChainFiltersRegressionAlgorithm extends QCAlgorithm {
  END_OF_2013: any = py.datetime(2013, 12, 31);
  MAX_LONG: any = (2 ** 62);
  declare _es: any;
  declare _esChainSeen: any;
  declare _gc: any;
  declare _gcChainSeen: any;
  declare _traded: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(1000000);
    // The contracts expiring within a year
    const es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME);
    es.setFilter((universe: any) => universe.expiration(0, 365));
    this._es = es.symbol;
    // The liquid contracts, by open interest
    const gc = this.addFuture(Futures.Metals.Gold, Resolution.Minute, Market.COMEX);
    gc.setFilter((universe: any) => universe.openInterest(100000, this.MAX_LONG));
    this._gc = gc.symbol;
    this._esChainSeen = false;
    this._gcChainSeen = false;
    this._traded = false;
    // The full chain from the universe data: December 2013 and March, June, September and December 2014
    const chain = this.futuresChain(this._es);
    if (chain.count !== 5) {
      throw Object.assign(new Error(`Expected 5 ES contracts but got ${chain.count}`), { name: "AssertionError" });
    }
    this._assertExpiries(chain.frontMonth(), "front_month()", [[2013, 12]]);
    this._assertExpiries(chain.backMonth(), "back_month()", [[2014, 3]]);
    this._assertExpiries(chain.backMonths(), "back_months()", [[2014, 3], [2014, 6], [2014, 9], [2014, 12]]);
    this._assertExpiries(chain.farthestExpiration(), "farthest_expiration()", [[2014, 12]]);
    this._assertExpiries(chain.expirationCycle([3, 9]), "expiration_cycle([3, 9])", [[2014, 3], [2014, 9]]);
    // ES contracts are named after their expiration month, so the contract month filters agree with the expiration ones
    this._assertExpiries(chain.contractMonths([3, 9]), "contract_months([3, 9])", [[2014, 3], [2014, 9]]);
    this._assertExpiries(chain.expiringBefore(this.END_OF_2013), "expiring_before(2013-12-31)", [[2013, 12]]);
    this._assertExpiries(chain.expiringAfter(this.END_OF_2013).expiringBefore(py.datetime(2014, 7, 1)), "expiring_after(2013-12-31).expiring_before(2014-07-01)", [[2014, 3], [2014, 6]]);
    this._assertExpiries(chain.expiration([py.next(py.list(chain.frontMonth())).expiry]), "expiration([front month expiry])", [[2013, 12]]);
    if ((chain.zeroDte().count !== 0 || !py.eq(chain.standardsOnly().count, chain.count) || chain.weeklysOnly().count !== 0)) {
      throw Object.assign(new Error("Expected no contract expiring today and only standard contracts"), { name: "AssertionError" });
    }
    // The liquidity filters read the universe data: only the front month has more than a million contracts open
    this._assertExpiries(chain.openInterest(1000000, this.MAX_LONG), "open_interest(1000000, max)", [[2013, 12]]);
    if ((!py.eq(chain.oi(0, 1000000).count, (chain.count - 1)) || !py.eq(chain.volume(1, this.MAX_LONG).count, py.sum(py.gen(chain, (x: any) => 1, (x: any) => (x.volume >= 1)))))) {
      throw Object.assign(new Error("Open interest or volume filter mismatch"), { name: "AssertionError" });
    }
  }

  onData(slice: Slice) {
    let frontMonth: any;
    let farthest: any;
    let minExpiry: any;
    let maxExpiry: any;
    let contract: any;
    const esChain = py.get(slice.futuresChains, this._es);
    if (esChain) {
      this._esChainSeen = true;
      // The universe selected the contracts expiring within a year, so the chain filters agree with it
      if ((esChain.count === 0 || esChain.count > 4 || !py.eq(esChain.expiration(0, 365).count, esChain.count) || !py.eq(esChain.expiringAfter(this.time).count, esChain.count) || esChain.zeroDte().count !== 0 || !py.eq(esChain.expirationCycle([3, 6, 9, 12]).count, esChain.count) || esChain.expirationCycle([1, 2]).count !== 0 || !py.eq(esChain.standardsOnly().count, esChain.count) || esChain.weeklysOnly().count !== 0)) {
        throw Object.assign(new Error("The ES slice chain disagrees with the universe filter"), { name: "AssertionError" });
      }
      frontMonth = esChain.frontMonth();
      farthest = esChain.farthestExpiration();
      minExpiry = py.min(py.gen(esChain, (x: any) => x.expiry));
      maxExpiry = py.max(py.gen(esChain, (x: any) => x.expiry));
      if ((frontMonth.count === 0 || py.any(py.gen(frontMonth, (x: any) => !py.eq(x.expiry, minExpiry))) || py.any(py.gen(farthest, (x: any) => !py.eq(x.expiry, maxExpiry))) || !py.eq(esChain.backMonths().count, (esChain.count - frontMonth.count)))) {
        throw Object.assign(new Error("Front month, back months or farthest expiration mismatch on the ES slice chain"), { name: "AssertionError" });
      }
      if ((!py.eq(esChain.openInterest(1, this.MAX_LONG).count, py.sum(py.gen(esChain, (x: any) => 1, (x: any) => (x.openInterest >= 1)))) || !py.eq(esChain.volume(1, this.MAX_LONG).count, py.sum(py.gen(esChain, (x: any) => 1, (x: any) => (x.volume >= 1)))))) {
        throw Object.assign(new Error("Open interest or volume filter mismatch on the ES slice chain"), { name: "AssertionError" });
      }
      // Buy the front contract expiring at least 90 days out
      if (!this._traded) {
        contract = py.next(py.list(esChain.expiringAfter(py.add(this.time, py.timedelta({ days: 90 }))).frontMonth()), null);
        if (contract != null) {
          this.marketOrder(contract.symbol, 1);
          this._traded = true;
        }
      }
    }
    const gcChain = py.get(slice.futuresChains, this._gc);
    if (gcChain) {
      this._gcChainSeen = true;
      // Only the December 2013 contract had more than a hundred thousand contracts open
      if ((gcChain.count === 0 || py.any(py.gen(gcChain, (x: any) => (py.year(x.expiry) !== 2013 || py.month(x.expiry) !== 12))) || !py.eq(gcChain.frontMonth().count, gcChain.count))) {
        throw Object.assign(new Error(`The GC slice chain disagrees with the universe filter: ${py.list(gcChain).map((x: any) => x.expiry)}`), { name: "AssertionError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._esChainSeen || !this._gcChainSeen || !this._traded)) {
      throw Object.assign(new Error(`Expected the ES chain (${this._esChainSeen}), the GC chain (${this._gcChainSeen}) and a trade (${this._traded})`), { name: "AssertionError" });
    }
  }

  _assertExpiries(chain: any, filterName: any, expected: any) {
    const actual = py.sorted(py.gen(chain, (x: any) => [py.year(x.expiry), py.month(x.expiry)]), null);
    if (!py.eq(actual, py.sorted(expected, null))) {
      throw Object.assign(new Error(`${filterName}: expected ${expected} but got ${actual}`), { name: "AssertionError" });
    }
  }
}
