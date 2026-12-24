// Port of Algorithm.Python/OptionRenameRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionRenameRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionRenameRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setCash(1000000);
    this.setStartDate(2013, 6, 28);
    this.setEndDate(2013, 7, 2);
    const option = this.addOption("TFCFA");
    // set our strike/expiry filter for this option chain
    option.setFilter(-1, 1, py.timedelta({ days: 0 }), py.timedelta({ days: 3650 }));
    // use the underlying equity as the benchmark
    this.setBenchmark("TFCFA");
  }

  /**
   * Event - v3.0 DATA EVENT HANDLER: (Pattern) Basic template for user to override for receiving all subscription data in a single event
   * <param name="slice">The current slice of data keyed by symbol string</param>
   */
  onData(slice: Slice) {
    let chain: any;
    let contracts: any;
    let contract: any;
    let underlyingSymbol: any;
    if (!this.portfolio.invested) {
      for (const kvp of py.iter(slice.optionChains)) {
        chain = kvp.value;
        if ((py.day(this.time) === 28 && py.hour(this.time) > 9 && py.minute(this.time) > 0)) {
          contracts = py.list(py.sorted(chain, (x: any) => x.expiry)).filter((i: any) => (i.right === OptionRight.Call && i.strike === 33 && py.eq(py.dateOf(i.expiry), py.dateOf(py.datetime(2013, 8, 17))))).map((i: any) => i);
          if (py.truthy(contracts)) {
            contract = contracts[0];
            this.buy(contract.symbol, 1);
            // Buy the underlying stock
            underlyingSymbol = contract.symbol.underlying;
            this.buy(underlyingSymbol, 100);
            // check
            if (py.float(contract.askPrice) !== 1.1) {
              throw Object.assign(new Error("Regression test failed: current ask price was not loaded from NWSA backtest file and is not $1.1"), { name: "ValueError" });
            }
          }
        }
      }
    } else if ((py.day(this.time) === 2 && py.hour(this.time) > 14 && py.minute(this.time) > 0)) {
      for (const kvp of py.iter(slice.optionChains)) {
        chain = kvp.value;
        this.liquidate();
        contracts = py.list(py.sorted(chain, (x: any) => x.expiry)).filter((i: any) => (i.right === OptionRight.Call && i.strike === 33 && py.eq(py.dateOf(i.expiry), py.dateOf(py.datetime(2013, 8, 17))))).map((i: any) => i);
      }
      if (py.truthy(contracts)) {
        contract = contracts[0];
        this.log(py.add("Bid Price", py.str(contract.bidPrice)));
        if (py.float(contract.bidPrice) !== 0.05) {
          throw Object.assign(new Error("Regression test failed: current bid price was not loaded from FOXA file and is not $0.05"), { name: "ValueError" });
        }
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
