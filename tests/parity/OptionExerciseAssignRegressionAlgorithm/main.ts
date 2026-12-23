// Port of Algorithm.Python/OptionExerciseAssignRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionExerciseAssignRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionExerciseAssignRegressionAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "GOOG";
  declare _assignedOption: any;
  declare equity: any;
  declare option: any;

  initialize() {
    this.setCash(100000);
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 28);
    this.equity = this.addEquity(this.underlyingTicker);
    this.option = this.addOption(this.underlyingTicker);
    // set our strike/expiry filter for this option chain
    this.option.setFilter(this.universeFunc.bind(this));
    this.setBenchmark(this.equity.symbol);
    this._assignedOption = false;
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
      // find the call options expiring today
      contracts = py.list(chain).filter((x: any) => (py.eq(py.dateOf(x.expiry), py.dateOf(this.time)) && x.strike < chain.underlying.price && x.right === OptionRight.Call));
      // sort the contracts by their strikes, find the second strike under market price
      sortedContracts = py.slice(py.sorted(contracts, (x: any) => x.strike, true), null, 2);
      if (py.truthy(sortedContracts)) {
        this.marketOrder(sortedContracts[0].symbol, 1);
        this.marketOrder(sortedContracts[1].symbol, -1);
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

  onAssignmentOrderEvent(assignmentEvent: OrderEvent) {
    this.log(py.str(assignmentEvent));
    this._assignedOption = true;
  }
}
