// Port of Algorithm.Python/CustomBenchmarkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomBenchmarkAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomBenchmarkAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Second);
    // Disabling the benchmark / setting to a fixed value
    // self.set_benchmark(lambda x: 0)
    // Set the benchmark to AAPL US Equity
    this.setBenchmark(QCSymbol.create("AAPL", SecurityType.Equity, Market.USA));
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
      this.debug("Purchased Stock");
    }
    const tupleResult = SymbolCache.tryGetSymbol("AAPL", null!);
    if (py.truthy(py.getItem(tupleResult, 0))) {
      throw Object.assign(new Error("Benchmark Symbol is not expected to be added to the Symbol cache"), { name: "AssertionError" });
    }
  }
}
