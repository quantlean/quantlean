// Port of Algorithm.Python/AutoRegressiveIntegratedMovingAverageRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AutoRegressiveIntegratedMovingAverageRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AutoRegressiveIntegratedMovingAverageRegressionAlgorithm extends QCAlgorithm {
  declare _ar: any;
  declare _arima: any;
  declare _last: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 1, 7);
    this.setEndDate(2013, 12, 11);
    this.settings.automaticIndicatorWarmUp = true;
    this.addEquity("SPY", Resolution.Daily);
    this._arima = this.arima("SPY", 1, 1, 1, 50);
    this._ar = this.arima("SPY", 1, 1, 0, 50);
    this._last = null;
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (this._arima.isReady) {
      if (py.abs((this._arima.current.value - this._ar.current.value)) > 1) {
        if (this._arima.current.value > this._last) {
          this.marketOrder("SPY", 1);
        } else {
          this.marketOrder("SPY", -1);
        }
      }
      this._last = this._arima.current.value;
    }
  }
}
