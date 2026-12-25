// py2ts: manual. Algorithm.Python/CustomBenchmarkRegressionAlgorithm.py is a different algorithm from the C# file of the same name
// (it checks a custom benchmark returned by a custom brokerage model on SPY daily and places no orders), and only the C# version
// carries expected statistics (Languages = { CSharp }). This port follows Algorithm.CSharp/CustomBenchmarkRegressionAlgorithm.cs:
// Lean GH issue 3572 — the benchmark would use custom data instead of the equity when both were present under one ticker.
import * as py from '../_prelude/py';

export class CustomBenchmarkRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.addEquity("AAPL", Resolution.Hour);
    this.addData(DummyCustomData, "AAPL");
    // set benchmark will use equity AAPL as benchmark
    this.setBenchmark("AAPL");
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("AAPL", 1);
      this.debug("Purchased Stock");
    }
  }
}

export class DummyCustomData extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean) {
    return new SubscriptionDataSource("NonExistingFile", SubscriptionTransportMedium.LocalFile);
  }
}
