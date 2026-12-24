// Port of Algorithm.Python/OptionOpenInterestRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionOpenInterestRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
// py2ts: manual — pandas in the Python version; written by hand over py.list(history), see docs/08-parity-corpus.md

export class OptionOpenInterestRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setCash(1000000);
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 6);
    const option = this.addOption("TWX");
    // set our strike/expiry filter for this option chain
    option.setFilter(-10, 10, py.timedelta({ days: 0 }), py.timedelta({ days: (365 * 2) }));
    // use the underlying equity as the benchmark
    this.setBenchmark("TWX");
  }

  onData(slice: Slice) {
    let history: any;
    let security: any;
    let openInterestCache: any;
    if (!this.portfolio.invested) {
      for (const chain of py.iter(slice.optionChains)) {
        for (const contract of py.iter(chain.value)) {
          if ((py.float(contract.symbol.id.strikePrice) === 72.5 && contract.symbol.id.optionRight === OptionRight.Call && py.eq(contract.symbol.id.date, py.datetime(2016, 1, 15)))) {
            // Python: DataFrame["openinterest"] with .index / .values; C#: History<OpenInterest>(symbol, 1 day).ToList()
            history = py.list<any>(this.history(OpenInterest, contract.symbol, py.timedelta({ days: 1 })));
            if ((history.length === 0 || history.some((x: any) => x.value === 0))) {
              throw Object.assign(new Error("Regression test failed: open interest history request is empty"), { name: "ValueError" });
            }
            security = py.getItem(this.securities, contract.symbol);
            openInterestCache = security.cache.getData(OpenInterest);
            if (openInterestCache === null) {
              throw Object.assign(new Error("Regression test failed: current open interest isn't in the security cache"), { name: "ValueError" });
            }
            if ((py.eq(py.dateOf(slice.time), py.dateOf(py.datetime(2014, 6, 5))) && (contract.openInterest !== 50 || security.openInterest !== 50))) {
              throw Object.assign(new Error("Regression test failed: current open interest was not correctly loaded and is not equal to 50"), { name: "ValueError" });
            }
            if ((py.eq(py.dateOf(slice.time), py.dateOf(py.datetime(2014, 6, 6))) && (contract.openInterest !== 70 || security.openInterest !== 70))) {
              throw Object.assign(new Error("Regression test failed: current open interest was not correctly loaded and is not equal to 70"), { name: "ValueError" });
            }
            if (py.eq(py.dateOf(slice.time), py.dateOf(py.datetime(2014, 6, 6)))) {
              this.marketOrder(contract.symbol, 1);
              this.marketOnCloseOrder(contract.symbol, -1);
            }
          }
        }
        if (py.all(py.gen(chain.value, (contract: any) => contract.openInterest === 0))) {
          throw Object.assign(new Error("Regression test failed: open interest is zero for all contracts"), { name: "ValueError" });
        }
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.str(orderEvent));
  }
}
