// Port of Algorithm.Python/WarmupAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/WarmupAlgorithm.cs.
import * as py from '../_prelude/py';

export class WarmupAlgorithm extends QCAlgorithm {
  declare fast: any;
  declare first: any;
  declare slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Second);
    const fastPeriod = 60;
    const slowPeriod = 3600;
    this.fast = this.ema("SPY", fastPeriod);
    this.slow = this.ema("SPY", slowPeriod);
    this.setWarmUp(slowPeriod);
    this.first = true;
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    if ((this.first && !this.isWarmingUp)) {
      this.first = false;
      this.log(py.format("Fast: {0}", this.fast.samples));
      this.log(py.format("Slow: {0}", this.slow.samples));
    }
    if (this.fast.current.value > this.slow.current.value) {
      this.setHoldings("SPY", 1);
    } else {
      this.setHoldings("SPY", -1);
    }
  }
}
