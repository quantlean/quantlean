// Port of Algorithm.Python/BasicTemplateOptionsFilterUniverseAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionsFilterUniverseAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionsFilterUniverseAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "GOOG";
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 28);
    this.setCash(100000);
    const equity = this.addEquity(this.underlyingTicker);
    const option = this.addOption(this.underlyingTicker);
    this.optionSymbol = option.symbol;
    // Set our custom universe filter
    option.setFilter(this.filterFunction.bind(this));
    // use the underlying equity as the benchmark
    this.setBenchmark(equity.symbol);
  }

  filterFunction(universe: any) {
    universe = universe.weeklysOnly().expiration(0, 1);
    return py.list(universe).filter((symbol: any) => (symbol.id.optionRight !== OptionRight.Put && (-10 < (universe.underlying.price - symbol.id.strikePrice) && (universe.underlying.price - symbol.id.strikePrice) < 10))).map((symbol: any) => symbol);
  }

  onData(slice: Slice) {
    let chain: any;
    let contracts: any;
    if (this.portfolio.invested) {
      return;
    }
    for (const kvp of py.iter(slice.optionChains)) {
      if (!py.eq(kvp.key, this.optionSymbol)) {
        continue;
      }
      // Get the first call strike under market price expiring today
      chain = kvp.value;
      contracts = py.list(py.sorted(chain, (x: any) => x.strike, true)).filter((option: any) => (py.eq(py.dateOf(option.expiry), py.dateOf(this.time)) && option.strike < chain.underlying.price)).map((option: any) => option);
      if (py.truthy(contracts)) {
        this.marketOrder(contracts[0].symbol, 1);
      }
    }
  }
}
