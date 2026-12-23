// Port of Algorithm.Python/SecuritySessionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SecuritySessionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class SecuritySessionRegressionAlgorithm extends QCAlgorithm {
  declare close: any;
  declare currentDate: any;
  declare high: any;
  declare low: any;
  declare open: any;
  declare previousSessionBar: any;
  declare security: any;
  declare securityWasRemoved: any;
  declare volume: any;

  initialize() {
    this.addSecurityInitializer(this.initializeSessionTracking.bind(this));
    this.initializeSecurity();
    // Check initial session values
    const session = this.security.session;
    if (session == null) {
      throw new RegressionTestException("Security.Session is none");
    }
    if ((session.open !== 0 || session.high !== 0 || session.low !== 0 || session.close !== 0 || session.volume !== 0 || session.openInterest !== 0)) {
      throw new RegressionTestException("Session should start with all zero values.");
    }
    this.securityWasRemoved = false;
    const _tmp1 = 0;
    this.open = _tmp1;
    this.close = _tmp1;
    this.high = _tmp1;
    this.volume = _tmp1;
    this.low = Infinity;
    this.currentDate = this.startDate;
    this.previousSessionBar = null;
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.afterMarketClose(this.security.symbol, 1), this.validateSessionBars.bind(this));
  }

  initializeSecurity() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.security = this.addEquity("SPY", Resolution.Hour);
  }

  initializeSessionTracking(security: any) {
    security.session.size = 3;
  }

  _areEqual(value1: any, value2: any) {
    const tolerance = 1e-10;
    return py.abs((value1 - value2)) <= tolerance;
  }

  validateSessionBars() {
    const session = this.security.session;
    // At this point the data was consolidated (market close)
    // Save previous session bar
    this.previousSessionBar = { date: this.currentDate, open: this.open, high: this.high, low: this.low, close: this.close, volume: this.volume };
    if (this.securityWasRemoved) {
      this.previousSessionBar = null;
      this.securityWasRemoved = false;
      return;
    }
    // Check current session values
    if ((!(py.truthy(this._areEqual(session.open, this.open))) || !(py.truthy(this._areEqual(session.high, this.high))) || !(py.truthy(this._areEqual(session.low, this.low))) || !(py.truthy(this._areEqual(session.close, this.close))) || !(py.truthy(this._areEqual(session.volume, this.volume))))) {
      throw new RegressionTestException("Mismatch in current session bar (OHLCV)");
    }
  }

  isWithinMarketHours(currentDateTime: any) {
    const marketOpen = py.timeOfDay(this.security.exchange.hours.getNextMarketOpen(py.dateOf(currentDateTime), false));
    const marketClose = py.timeOfDay(this.security.exchange.hours.getNextMarketClose(py.dateOf(currentDateTime), false));
    const currentTime = py.timeOfDay(currentDateTime);
    return (marketOpen < currentTime && currentTime <= marketClose);
  }

  onData(data: Slice) {
    if (!py.truthy(this.isWithinMarketHours(data.time))) {
      return;
    }
    // Accumulate data within regular market hours
    // to later compare against the Session values
    this.accumulateSessionData(data);
  }

  accumulateSessionData(data: any) {
    let session: any;
    const symbol = this.security.symbol;
    if (py.eq(py.dateOf(this.currentDate), py.dateOf(data.time))) {
      if (this.open === 0) {
        this.open = py.getItem(data, symbol).open;
      }
      this.high = Math.max(this.high, py.getItem(data, symbol).high);
      this.low = Math.min(this.low, py.getItem(data, symbol).low);
      this.close = py.getItem(data, symbol).close;
      this.volume += py.getItem(data, symbol).volume;
    } else {
      if (this.previousSessionBar != null) {
        session = this.security.session;
        if ((!py.eq(py.getItem(this.previousSessionBar, "open"), py.getItem(session, 1).open) || !py.eq(py.getItem(this.previousSessionBar, "high"), py.getItem(session, 1).high) || !py.eq(py.getItem(this.previousSessionBar, "low"), py.getItem(session, 1).low) || !py.eq(py.getItem(this.previousSessionBar, "close"), py.getItem(session, 1).close) || !py.eq(py.getItem(this.previousSessionBar, "volume"), py.getItem(session, 1).volume))) {
          throw new RegressionTestException("Mismatch in previous session bar (OHLCV)");
        }
      }
      // This is the first data point of the new session
      this.open = py.getItem(data, symbol).open;
      this.close = py.getItem(data, symbol).close;
      this.high = py.getItem(data, symbol).high;
      this.low = py.getItem(data, symbol).low;
      this.volume = py.getItem(data, symbol).volume;
      this.currentDate = data.time;
    }
  }
}
