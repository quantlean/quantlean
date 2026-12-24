// Port of Algorithm.Python/SecuritySessionWithFuturesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SecuritySessionWithFuturesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { SecuritySessionRegressionAlgorithm } from '../SecuritySessionRegressionAlgorithm/main';

export class SecuritySessionWithFuturesRegressionAlgorithm extends SecuritySessionRegressionAlgorithm {
  declare askHigh: any;
  declare askLow: any;
  declare askPrice: any;
  declare bidHigh: any;
  declare bidLow: any;
  declare bidPrice: any;
  declare close: any;
  declare currentDate: any;
  declare high: any;
  declare low: any;
  declare open: any;
  declare previousOpenInterest: any;
  declare previousSessionBar: any;
  declare security: any;
  declare securityWasRemoved: any;
  declare volume: any;

  initializeSecurity() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.security = this.addFuture(Futures.Metals.Gold, Resolution.Tick);
    this.bidPrice = 0;
    this.askPrice = 0;
    this.bidHigh = 0;
    this.bidLow = Infinity;
    this.askLow = Infinity;
    this.askHigh = 0;
    this.previousOpenInterest = 0;
  }

  isWithinMarketHours(currentDateTime: any) {
    return this.security.exchange.hours.isOpen(currentDateTime, false);
  }

  accumulateSessionData(data: any) {
    let midPrice: any;
    let session: any;
    const symbol = this.security.symbol;
    for (const tick of py.getItem(data.ticks, symbol)) {
      if (tick.tickType === TickType.Trade) {
        this.volume += tick.quantity;
      }
      if (py.eq(py.dateOf(this.currentDate), py.dateOf(tick.time))) {
        if (tick.bidPrice !== 0) {
          this.bidPrice = tick.bidPrice;
          this.bidLow = Math.min(this.bidLow, tick.bidPrice);
          this.bidHigh = Math.max(this.bidHigh, tick.bidPrice);
        }
        if (tick.askPrice !== 0) {
          this.askPrice = tick.askPrice;
          this.askLow = Math.min(this.askLow, tick.askPrice);
          this.askHigh = Math.max(this.askHigh, tick.askPrice);
        }
        if ((this.bidPrice !== 0 && this.askPrice !== 0)) {
          midPrice = ((this.bidPrice + this.askPrice) / 2);
          if (this.open === 0) {
            this.open = midPrice;
          }
          this.close = midPrice;
        }
        if ((this.bidHigh !== 0 && this.askHigh !== 0)) {
          this.high = Math.max(this.high, ((this.bidHigh + this.askHigh) / 2));
        }
        if ((this.bidLow !== Infinity && this.askLow !== Infinity)) {
          this.low = Math.min(this.low, ((this.bidLow + this.askLow) / 2));
        }
      } else {
        if (this.previousSessionBar != null) {
          session = this.security.session;
          if ((!py.eq(py.getItem(this.previousSessionBar, "open"), py.getItem(session, 1).open) || !py.eq(py.getItem(this.previousSessionBar, "high"), py.getItem(session, 1).high) || !py.eq(py.getItem(this.previousSessionBar, "low"), py.getItem(session, 1).low) || !py.eq(py.getItem(this.previousSessionBar, "close"), py.getItem(session, 1).close) || !py.eq(py.getItem(this.previousSessionBar, "volume"), py.getItem(session, 1).volume) || !py.eq(py.getItem(this.previousSessionBar, "open_interest"), py.getItem(session, 1).openInterest))) {
            throw new RegressionTestException("Mismatch in previous session bar (OHLCV)");
          }
        }
        // This is the first data point of the new session
        this.open = ((this.bidPrice + this.askPrice) / 2);
        this.low = Infinity;
        this.bidLow = Infinity;
        this.askLow = Infinity;
        this.volume = 0;
        this.currentDate = tick.time;
      }
    }
  }

  validateSessionBars() {
    const session = this.security.session;
    // At this point the data was consolidated (market close)
    // Save previous session bar
    this.previousSessionBar = { date: this.currentDate, open: this.open, high: this.high, low: this.low, close: this.close, volume: this.volume, open_interest: this.security.openInterest };
    if (this.securityWasRemoved) {
      this.previousSessionBar = null;
      this.securityWasRemoved = false;
      return;
    }
    // Check current session values
    if ((!(py.truthy(this._areEqual(session.open, this.open))) || !(py.truthy(this._areEqual(session.high, this.high))) || !(py.truthy(this._areEqual(session.low, this.low))) || !(py.truthy(this._areEqual(session.close, this.close))) || !(py.truthy(this._areEqual(session.volume, this.volume))) || !(py.truthy(this._areEqual(session.openInterest, this.security.openInterest))))) {
      throw new RegressionTestException("Mismatch in current session bar (OHLCV)");
    }
  }
}
