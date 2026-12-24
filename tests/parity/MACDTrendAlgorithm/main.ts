// Port of Algorithm.Python/MACDTrendAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MACDTrendAlgorithm.cs.
import * as py from '../_prelude/py';

export class MACDTrendAlgorithm extends QCAlgorithm {
  declare __macd: any;
  declare __previous: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2004, 1, 1); // Set Start Date
    this.setEndDate(2015, 1, 1); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Daily);
    // define our daily macd(12,26) with a 9 day signal
    this.__macd = this.macd("SPY", 12, 26, 9, MovingAverageType.Exponential, Resolution.Daily);
    this.__previous = py.datetime(1, 1, 1);
    this.plotIndicator("MACD", true, this.__macd, this.__macd.signal);
    this.plotIndicator("SPY", this.__macd.fast, this.__macd.slow);
  }

  /** on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    // wait for our macd to fully initialize
    if (!this.__macd.isReady) {
      return;
    }
    // only once per day
    if (py.eq(py.dateOf(this.__previous), py.dateOf(this.time))) {
      return;
    }
    // define a small tolerance on our checks to avoid bouncing
    const tolerance = 0.0025;
    const holdings = py.getItem(this.portfolio, "SPY").quantity;
    const signalDeltaPercent = ((this.__macd.current.value - this.__macd.signal.current.value) / this.__macd.fast.current.value);
    // if our macd is greater than our signal, then let's go long
    if ((holdings <= 0 && signalDeltaPercent > tolerance)) {
      this.setHoldings("SPY", 1.0);
    } else if ((holdings >= 0 && signalDeltaPercent < -tolerance)) {
      this.liquidate("SPY");
    }
    this.__previous = this.time;
  }
}
