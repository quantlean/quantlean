// Port of Algorithm.Python/MarketOnCloseOrderBufferRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarketOnCloseOrderBufferRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class MarketOnCloseOrderBufferRegressionAlgorithm extends QCAlgorithm {
  _validOrderTicket: any = null;
  _invalidOrderTicket: any = null;
  declare _validOrderTicketExtendedMarketHours: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 8); // Set End Date
    this.addEquity("SPY", Resolution.Minute);
    const mocAtPostMarket = () => {
      this._validOrderTicketExtendedMarketHours = this.marketOnCloseOrder("SPY", 2);
    };
    this.schedule.on(this.dateRules.today, this.timeRules.at(17, 0), mocAtPostMarket);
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
