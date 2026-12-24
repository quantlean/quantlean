// Port of Algorithm.Python/BasicTemplateIndiaIndexAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateIndiaIndexAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template framework algorithm uses framework components to define the algorithm. */
export class BasicTemplateIndiaIndexAlgorithm extends QCAlgorithm {
  declare _emaFast: any;
  declare _emaSlow: any;
  declare marketTicket: any;
  declare nifty: any;
  declare niftyEtf: any;

  /** initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setAccountCurrency("INR"); // Set Account Currency
    this.setStartDate(2019, 1, 1); // Set Start Date
    this.setEndDate(2019, 1, 5); // Set End Date
    this.setCash(1000000); // Set Strategy Cash
    // Use indicator for signal; but it cannot be traded
    this.nifty = this.addIndex("NIFTY50", Resolution.Minute, Market.India).symbol;
    // Trade Index based ETF
    this.niftyEtf = this.addEquity("JUNIORBEES", Resolution.Minute, Market.India).symbol;
    // Set Order Properties as per the requirements for order placement
    this.defaultOrderProperties = new IndiaOrderProperties(Exchange.NSE);
    // Define indicator
    this._emaSlow = this.ema(this.nifty, 80);
    this._emaFast = this.ema(this.nifty, 200);
    this.debug(py.add("numpy test >>> print numpy.pi: ", py.str(py.np.pi)));
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if ((!py.truthy(data.bars.containsKey(this.nifty)) || !py.truthy(data.bars.containsKey(this.niftyEtf)))) {
      return;
    }
    if (!this._emaSlow.isReady) {
      return;
    }
    if (this._emaFast > this._emaSlow) {
      if (!this.portfolio.invested) {
        this.marketTicket = this.marketOrder(this.niftyEtf, 1);
      }
    } else {
      this.liquidate();
    }
  }

  onEndOfAlgorithm() {
    if (py.getItem(this.portfolio, this.nifty).totalSaleVolume > 0) {
      throw Object.assign(new Error("Index is not tradable."), { name: "AssertionError" });
    }
  }
}
