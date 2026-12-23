// Port of Algorithm.Python/ZeroedBenchmarkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ZeroedBenchmarkRegressionAlgorithm.cs.

export class ZeroedBenchmarkRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setCash(100000);
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    // Add Equity
    this.addEquity("SPY", Resolution.Hour);
    // Use our Test Brokerage Model with zeroed default benchmark
    this.setBrokerageModel(new TestBrokerageModel());
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 1);
    }
  }
}

export class TestBrokerageModel extends DefaultBrokerageModel {
  getBenchmark(securities: any) {
    return new FuncBenchmark(this.func.bind(this));
  }

  func(datetime: any) {
    return 0;
  }
}
