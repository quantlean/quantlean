// Port of Algorithm.Python/SecuritySeederRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SecuritySeederRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class SecuritySeederRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 10);
    this.setSecurityInitializer(new BrokerageModelSecurityInitializer(this.brokerageModel, new FuncSecuritySeeder(this.getLastKnownPrices.bind(this))));
    this.addEquity("SPY", Resolution.Minute);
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

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const addedSecurity of py.iter(changes.addedSecurities)) {
      if ((!addedSecurity.hasData || addedSecurity.askPrice === 0 || addedSecurity.bidPrice === 0 || addedSecurity.bidSize === 0 || addedSecurity.askSize === 0 || addedSecurity.price === 0 || addedSecurity.volume === 0 || addedSecurity.high === 0 || addedSecurity.low === 0 || addedSecurity.open === 0 || addedSecurity.close === 0)) {
        throw Object.assign(new Error(`Security ${addedSecurity.symbol} was not warmed up!`), { name: "ValueError" });
      }
    }
  }
}
