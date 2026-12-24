// Port of Algorithm.Python/MarketOnCloseOrderBufferExtendedMarketHoursRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarketOnCloseOrderBufferExtendedMarketHoursRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * This regression test is a version of "MarketOnCloseOrderBufferRegressionAlgorithm"
 * where we test market-on-close modeling with data from the post market.
 */
export class MarketOnCloseOrderBufferExtendedMarketHoursRegressionAlgorithm extends QCAlgorithm {
  _validOrderTicket: any = null;
  _invalidOrderTicket: any = null;
  _validOrderTicketExtendedMarketHours: any = null;
  declare _validOrderTicketAtMidnight: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 8); // Set End Date
    this.addEquity("SPY", Resolution.Minute, undefined, undefined, undefined, true);
    const mocAtMidNight = () => {
      this._validOrderTicketAtMidnight = this.marketOnCloseOrder("SPY", 2);
    };
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.midnight, mocAtMidNight);
    // Modify our submission buffer time to 10 minutes
    MarketOnCloseOrder.submissionTimeBuffer = py.timedelta({ minutes: 10 });
  }

  onData(data: Slice) {
    if ((py.hour(this.time) === 15 && py.minute(this.time) === 49 && !this._validOrderTicket)) {
      this._validOrderTicket = this.marketOnCloseOrder("SPY", 2);
    }
    // Will throw an order error and be marked invalid
    if ((py.hour(this.time) === 15 && py.minute(this.time) === 51 && !this._invalidOrderTicket)) {
      this._invalidOrderTicket = this.marketOnCloseOrder("SPY", 2);
    }
    // Will not throw an order error and execute
    if ((py.hour(this.time) === 16 && py.minute(this.time) === 48 && !this._validOrderTicketExtendedMarketHours)) {
      this._validOrderTicketExtendedMarketHours = this.marketOnCloseOrder("SPY", 2);
    }
  }

  onEndOfAlgorithm() {
    MarketOnCloseOrder.submissionTimeBuffer = MarketOnCloseOrder.DefaultSubmissionTimeBuffer;
    if (this._validOrderTicket.status !== OrderStatus.Filled) {
      throw Object.assign(new Error("Valid order failed to fill"), { name: "AssertionError" });
    }
    if (this._invalidOrderTicket.status !== OrderStatus.Invalid) {
      throw Object.assign(new Error("Invalid order was not rejected"), { name: "AssertionError" });
    }
    if (this._validOrderTicketExtendedMarketHours.status !== OrderStatus.Filled) {
      throw Object.assign(new Error("Valid order during extended market hours failed to fill"), { name: "AssertionError" });
    }
  }
}
