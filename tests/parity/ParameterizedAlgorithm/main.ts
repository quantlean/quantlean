// Port of Algorithm.Python/ParameterizedAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ParameterizedAlgorithm.cs.

export class ParameterizedAlgorithm extends QCAlgorithm {
  declare fast: any;
  declare slow: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY");
    // Receive parameters from the Job
    const fastPeriod = this.getParameter("ema-fast", 100);
    const slowPeriod = this.getParameter("ema-slow", 200);
    this.fast = this.ema("SPY", fastPeriod);
    this.slow = this.ema("SPY", slowPeriod);
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    // wait for our indicators to be ready
    if ((!this.fast.isReady || !this.slow.isReady)) {
      return;
    }
    const fast = this.fast.current.value;
    const slow = this.slow.current.value;
    if (fast > (slow * 1.001)) {
      this.setHoldings("SPY", 1);
    } else if (fast < (slow * 0.999)) {
      this.liquidate("SPY");
    }
  }
}
