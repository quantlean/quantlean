// Port of Algorithm.Python/RollingWindowAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RollingWindowAlgorithm.cs.
import * as py from '../_prelude/py';

export class RollingWindowAlgorithm extends QCAlgorithm {
  declare _sma: any;
  declare _smaWin: any;
  declare _window: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 1); // Set Start Date
    this.setEndDate(2013, 11, 1); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("SPY", Resolution.Daily);
    // Creates a Rolling Window indicator to keep the 2 TradeBars
    this._window = new RollingWindow(2); // For other security types, use QuoteBar
    // Creates an indicator and adds to a rolling window when it is updated
    this._sma = this.sma("SPY", 5);
    this._sma.updated.add(this._smaUpdated.bind(this));
    this._smaWin = new RollingWindow(5);
  }

  /** Adds updated values to rolling window */
  _smaUpdated(sender: any, updated: any) {
    this._smaWin.add(updated);
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    // Add SPY TradeBar in rolling window
    this._window.add(py.getItem(data, "SPY"));
    // Wait for windows to be ready.
    if (!((this._window.isReady && this._smaWin.isReady))) {
      return;
    }
    const currBar = py.getItem(this._window, 0); // Current bar has index zero.
    const pastBar = py.getItem(this._window, 1); // Past bar has index one.
    this.log(`Price: ${py.str(pastBar.time)} -> ${pastBar.close} ... ${py.str(currBar.time)} -> ${currBar.close}`);
    const currSma = py.getItem(this._smaWin, 0); // Current SMA has index zero.
    const pastSma = py.getItem(this._smaWin, (this._smaWin.count - 1)); // Oldest SMA has index of window count minus 1.
    this.log(`SMA:   ${py.str(pastSma.time)} -> ${pastSma.value} ... ${py.str(currSma.time)} -> ${currSma.value}`);
    if ((!this.portfolio.invested && currSma.value > pastSma.value)) {
      this.setHoldings("SPY", 1);
    }
  }
}
