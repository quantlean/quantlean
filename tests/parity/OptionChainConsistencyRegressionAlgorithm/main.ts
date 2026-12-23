// Port of Algorithm.Python/OptionChainConsistencyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainConsistencyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainConsistencyRegressionAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "GOOG";
  declare equity: any;
  declare option: any;

  initialize() {
    this.setCash(10000);
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.equity = this.addEquity(this.underlyingTicker);
    this.option = this.addOption(this.underlyingTicker);
    // set our strike/expiry filter for this option chain
    this.option.setFilter(this.universeFunc.bind(this));
    this.setBenchmark(this.equity.symbol);
  }

  onData(slice: Slice) {
    let chain: any;
    let contracts: any;
    let sortedContracts: any;
    if (this.portfolio.invested) {
      return;
    }
    for (const kvp of py.iter(slice.optionChains)) {
      chain = kvp.value;
      for (const o of py.iter(chain)) {
        if (!py.truthy(this.securities.containsKey(o.symbol))) {
          this.log(py.format("Inconsistency found: option chains contains contract {0} that is not available in securities manager and not available for trading", o.symbol.value));
        }
      }
      contracts = py.list(chain).filter((x: any) => (py.eq(py.dateOf(x.expiry), py.dateOf(this.time)) && x.strike < chain.underlying.price && x.right === OptionRight.Call));
      sortedContracts = py.sorted(contracts, (x: any) => x.strike, true);
      if (py.len(sortedContracts) > 2) {
        this.marketOrder(sortedContracts[2].symbol, 1);
        this.marketOnCloseOrder(sortedContracts[2].symbol, -1);
      }
    }
  }

  // set our strike/expiry filter for this option chain
  universeFunc(universe: any) {
    return universe.includeWeeklys().strikes(-2, 2).expiration(py.timedelta({ days: 0 }), py.timedelta({ days: 10 }));
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
