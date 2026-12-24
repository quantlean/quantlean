// Port of Algorithm.Python/FutureUniverseFiltersRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureUniverseFiltersRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureUniverseFiltersRegressionAlgorithm extends QCAlgorithm {
  END_OF_2013: any = py.datetime(2013, 12, 31);
  END_OF_NOVEMBER_2014: any = py.datetime(2014, 11, 30);
  declare _es: any;
  declare _esChainSeen: any;
  declare _gc: any;
  declare _gcChainSeen: any;
  declare _traded: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(1000000);
    // The 2014 contracts up to September
    const es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME);
    es.setFilter((universe: any) => universe.expiringAfter(this.END_OF_2013).expiringBefore(this.END_OF_NOVEMBER_2014));
    this._es = es.symbol;
    // The contracts expiring this year
    const gc = this.addFuture(Futures.Metals.Gold, Resolution.Minute, Market.COMEX);
    gc.setFilter((universe: any) => universe.expiringBefore(py.datetime(2014, 1, 1)));
    this._gc = gc.symbol;
    this._esChainSeen = false;
    this._gcChainSeen = false;
    this._traded = false;
    // The full chain from the universe data lists the December 2013 contract and the March to December 2014 ones
    const chain = this.futuresChain(this._es);
    const expiries = py.sorted(py.gen(chain, (x: any) => x.expiry), null);
    if ((py.len(expiries) !== 5 || expiries[0] > this.END_OF_2013 || py.any(py.gen(py.slice(expiries, 1), (x: any) => x.year !== 2014)))) {
      throw Object.assign(new Error(`Unexpected ES chain expiries: ${expiries}`), { name: "AssertionError" });
    }
  }

  onData(slice: Slice) {
    const esChain = py.get(slice.futuresChains, this._es);
    if (esChain) {
      this._esChainSeen = true;
      // March, June and September 2014
      if ((esChain.count === 0 || esChain.count > 3 || py.any(py.gen(esChain, (x: any) => (x.expiry <= this.END_OF_2013 || x.expiry >= this.END_OF_NOVEMBER_2014))))) {
        throw Object.assign(new Error(`The ES chain disagrees with the universe filter: ${py.list(esChain).map((x: any) => x.expiry)}`), { name: "AssertionError" });
      }
      if (!this._traded) {
        this.marketOrder(py.minBy(esChain, (x: any) => x.expiry).symbol, 1);
        this._traded = true;
      }
    }
    const gcChain = py.get(slice.futuresChains, this._gc);
    if (gcChain) {
      this._gcChainSeen = true;
      // October, November and December 2013
      if ((gcChain.count === 0 || gcChain.count > 3 || py.any(py.gen(gcChain, (x: any) => py.year(x.expiry) !== 2013)))) {
        throw Object.assign(new Error(`The GC chain disagrees with the universe filter: ${py.list(gcChain).map((x: any) => x.expiry)}`), { name: "AssertionError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if ((!this._esChainSeen || !this._gcChainSeen || !this._traded)) {
      throw Object.assign(new Error(`Expected the ES chain (${this._esChainSeen}), the GC chain (${this._gcChainSeen}) and a trade (${this._traded})`), { name: "AssertionError" });
    }
  }
}
