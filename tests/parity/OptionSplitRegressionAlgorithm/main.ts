// Port of Algorithm.Python/OptionSplitRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionSplitRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionSplitRegressionAlgorithm extends QCAlgorithm {
  declare contract: any;

  initialize() {
    this.setCash(1000000);
    this.setStartDate(2014, 6, 6);
    this.setEndDate(2014, 6, 9);
    const option = this.addOption("AAPL");
    // set our strike/expiry filter for this option chain
    option.setFilter(this.universeFunc.bind(this));
    this.setBenchmark("AAPL");
    this.contract = null;
  }

  onData(slice: Slice) {
    let chain: any;
    let contracts: any;
    let sortedContracts: any;
    let optionsHold: any;
    let holdings: any;
    if (!this.portfolio.invested) {
      if ((py.hour(this.time) > 9 && py.minute(this.time) > 0)) {
        for (const kvp of py.iter(slice.optionChains)) {
          chain = kvp.value;
          contracts = py.list(chain).filter((x: any) => (x.strike === 650 && x.right === OptionRight.Call));
          sortedContracts = py.sorted(contracts, (x: any) => x.expiry);
        }
        if (py.len(sortedContracts) > 1) {
          this.contract = sortedContracts[1];
          this.buy(this.contract.symbol, 1);
        }
      }
    } else if ((py.day(this.time) > 6 && py.hour(this.time) > 14 && py.minute(this.time) > 0)) {
      this.liquidate();
    }
    if (this.portfolio.invested) {
      optionsHold = py.list(this.portfolio.securities).filter((x: any) => x.value.holdings.absoluteQuantity !== 0).map((x: any) => x);
      holdings = optionsHold[0].value.holdings.absoluteQuantity;
      if ((py.day(this.time) === 6 && holdings !== 1)) {
        this.log(py.format("Expected position quantity of 1 but was {0}", holdings));
      }
      if ((py.day(this.time) === 9 && holdings !== 7)) {
        this.log(py.format("Expected position quantity of 7 but was {0}", holdings));
      }
    }
  }

  // set our strike/expiry filter for this option chain
  universeFunc(universe: any) {
    return universe.includeWeeklys().strikes(-2, 2).expiration(py.timedelta({ days: 0 }), py.timedelta({ days: (365 * 2) }));
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
