// Port of Algorithm.Python/BasicTemplateIndiaAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateIndiaAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template framework algorithm uses framework components to define the algorithm. */
export class BasicTemplateIndiaAlgorithm extends QCAlgorithm {

  /** initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setAccountCurrency("INR"); // Set Account Currency
    this.setStartDate(2019, 1, 23); // Set Start Date
    this.setEndDate(2019, 10, 31); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("YESBANK", Resolution.Minute, Market.India);
    this.debug(py.add("numpy test >>> print numpy.pi: ", py.str(py.np.pi)));
    // Set Order Properties as per the requirements for order placement
    this.defaultOrderProperties = new IndiaOrderProperties(Exchange.NSE);
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.marketOrder("YESBANK", 1);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(py.format("Purchased Stock: {0}", orderEvent.symbol));
    }
  }
}
