// Port of Algorithm.Python/OpenInterestFuturesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OpenInterestFuturesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OpenInterestFuturesRegressionAlgorithm extends QCAlgorithm {
  expectedExpiryDates: any = new Set([py.datetime(2013, 12, 27), py.datetime(2014, 2, 26)]);

  initialize() {
    this.universeSettings.resolution = Resolution.Tick;
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 11);
    this.setCash(10000000);
    // set framework models
    const universe = new OpenInterestFutureUniverseSelectionModel(this, (dateTime: any) => [QCSymbol.create(Futures.Metals.Gold, SecurityType.Future, Market.COMEX)], null!, py.len(this.expectedExpiryDates));
    this.setUniverseSelection(universe);
  }

  onData(data: Slice) {
    let matched: any;
    if ((this.transactions.ordersCount === 0 && data.hasData)) {
      matched = py.list(py.list(py.keys(data)).filter((s: any) => (!(py.contains(this.expectedExpiryDates, s.id.date)) && !py.truthy(s.isCanonical()))));
      if (py.len(matched) !== 0) {
        throw Object.assign(new Error((`${py.len(matched)}/${py.len(py.keys(data))} were unexpected expiry date(s): ` + py.list(py.list(py.list(matched).map((x: any) => x.id.date))).join(", "))), { name: "AssertionError" });
      }
      for (const symbol of py.keys(data)) {
        this.marketOrder(symbol, 1);
      }
    } else if (py.any(py.gen(this.portfolio, (p: any) => p.value.invested))) {
      this.liquidate();
    }
  }
}
