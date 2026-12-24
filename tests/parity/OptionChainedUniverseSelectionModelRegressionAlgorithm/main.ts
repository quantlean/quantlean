// Port of Algorithm.Python/OptionChainedUniverseSelectionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainedUniverseSelectionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainedUniverseSelectionModelRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2014, 6, 6);
    this.setEndDate(2014, 6, 6);
    this.setCash(100000);
    const universe = this.addUniverse("my-minute-universe-name", (time: any) => ["AAPL", "TWX"]);
    this.addUniverseSelection(new OptionChainedUniverseSelectionModel(universe, (u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180)));
  }

  onData(slice: Slice) {
    let contracts: any;
    let symbol: any;
    if ((this.portfolio.invested || !((py.truthy(this.isMarketOpen("AAPL")) && py.truthy(this.isMarketOpen("TWX")))))) {
      return;
    }
    const values = py.list(py.list(py.list(slice.optionChains).filter((x: any) => (py.eq(x.key, "?AAPL") || py.eq(x.key, "?TWX")))).map((x: any) => x.value));
    for (const chain of values) {
      contracts = py.sorted(py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true), (x: any) => x.right, true);
      // if found, trade it
      if (py.len(contracts) === 0) {
        return;
      }
      symbol = contracts[0].symbol;
      this.marketOrder(symbol, 1);
      this.marketOnCloseOrder(symbol, -1);
    }
  }
}
