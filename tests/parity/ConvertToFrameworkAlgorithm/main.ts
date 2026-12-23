// Port of Algorithm.Python/ConvertToFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConvertToFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Demonstration algorithm showing how to easily convert an old algorithm into the framework. */
export class ConvertToFrameworkAlgorithm extends QCAlgorithm {
  fastEmaPeriod: any = 12;
  slowEmaPeriod: any = 26;
  declare _macd: any;
  declare _symbol: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2004, 1, 1);
    this.setEndDate(2015, 1, 1);
    this._symbol = this.addSecurity(SecurityType.Equity, "SPY", Resolution.Daily).symbol;
    // define our daily macd(12,26) with a 9 day signal
    this._macd = this.macd(this._symbol, this.fastEmaPeriod, this.slowEmaPeriod, 9, MovingAverageType.Exponential, Resolution.Daily);
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   * Args:
   *     data: Slice object with your stock data
   */
  onData(data: Slice) {
    // wait for our indicator to be ready
    if ((!this._macd.isReady || !py.truthy(data.containsKey(this._symbol)) || py.getItem(data, this._symbol) == null)) {
      return;
    }
    const holding = py.getItem(this.portfolio, this._symbol);
    const signalDeltaPercent = (py.float((this._macd.current.value - this._macd.signal.current.value)) / py.float(this._macd.fast.current.value));
    const tolerance = 0.0025;
    // if our macd is greater than our signal, then let's go long
    if ((holding.quantity <= 0 && signalDeltaPercent > tolerance)) {
      this.emitInsights(Insight.price(this._symbol, py.timedelta({ days: this.fastEmaPeriod }), InsightDirection.Up));
      // longterm says buy as well
      this.setHoldings(this._symbol, 1);
    } else if ((holding.quantity >= 0 && signalDeltaPercent < -tolerance)) {
      this.emitInsights(Insight.price(this._symbol, py.timedelta({ days: this.fastEmaPeriod }), InsightDirection.Down));
      this.setHoldings(this._symbol, -1);
    }
    // if we wanted to liquidate our positions
    // 1. Call emit_insights with insights created in the correct direction -- Flat
    // self.emit_insights(
    // Creates an insight for our symbol, predicting that it will move down or up within the fast ema period number of days, depending on our current position
    // Insight.price(self._symbol, timedelta(self.fast_ema_period), InsightDirection.FLAT)
    // )
    // self.liquidate()
    // plot both lines
    this.plot("MACD", this._macd, this._macd.signal);
    this.plot(this._symbol.value, this._macd.fast, this._macd.slow);
    this.plot(this._symbol.value, "Open", py.getItem(data, this._symbol).open);
  }
}
