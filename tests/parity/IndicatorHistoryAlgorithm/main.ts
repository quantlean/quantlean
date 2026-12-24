// Port of Algorithm.Python/IndicatorHistoryAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndicatorHistoryAlgorithm.cs.
import * as py from '../_prelude/py';

/** Demonstration algorithm of indicators' history window usage. */
export class IndicatorHistoryAlgorithm extends QCAlgorithm {
  declare _symbol: any;
  declare bollingerBands: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 1, 1);
    this.setEndDate(2014, 12, 31);
    this.setCash(25000);
    this._symbol = this.addEquity("SPY", Resolution.Daily).symbol;
    this.bollingerBands = this.bb(this._symbol, 20, 2.0, undefined, Resolution.Daily);
    // Let's keep BB values for a 20 day period
    this.bollingerBands.window.size = 20;
    // Also keep the same period of data for the middle band
    this.bollingerBands.middleBand.window.size = 20;
  }

  onData(slice: Slice) {
    if (!this.bollingerBands.window.isReady) {
      return;
    }
    // We can access the current and oldest (in our period) values of the indicator
    this.log(`Current BB value: ${py.str(py.getItem(this.bollingerBands, 0).endTime)} - ${py.getItem(this.bollingerBands, 0).value}`);
    this.log(`Oldest BB value: ${py.str(py.getItem(this.bollingerBands, (this.bollingerBands.window.count - 1)).endTime)} - ${py.getItem(this.bollingerBands, (this.bollingerBands.window.count - 1)).value}`);
    // Let's log the BB values for the last 20 days, for demonstration purposes on how they can be enumerated
    for (const dataPoint of py.iter(this.bollingerBands)) {
      this.log(`BB @${py.str(dataPoint.endTime)}: ${dataPoint.value}`);
    }
    // We can also do the same for internal indicators:
    const middleBand = this.bollingerBands.middleBand;
    this.log(`Current BB Middle Band value: ${py.str(py.getItem(middleBand, 0).endTime)} - ${py.getItem(middleBand, 0).value}`);
    this.log(`Oldest BB Middle Band value: ${py.str(py.getItem(middleBand, (middleBand.window.count - 1)).endTime)} - ${py.getItem(middleBand, (middleBand.window.count - 1)).value}`);
    for (const dataPoint of py.iter(middleBand)) {
      this.log(`BB Middle Band @${py.str(dataPoint.endTime)}: ${dataPoint.value}`);
    }
    // We are done now!
    this.quit();
  }
}
