// Port of Algorithm.Python/BasicTemplateCfdAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateCfdAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateCfdAlgorithm extends QCAlgorithm {
  declare _symbol: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setAccountCurrency("EUR");
    this.setStartDate(2019, 2, 20);
    this.setEndDate(2019, 2, 21);
    this.setCash("EUR", 100000);
    this._symbol = this.addCfd("DE30EUR").symbol;
    // Historical Data
    const history = this.history(this._symbol, 60, Resolution.Daily);
    this.log(`Received ${py.len(history)} bars from CFD historical data call.`);
  }

  /**
   * OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   * Arguments:
   *     slice: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let quoteBar: any;
    // Access Data
    if (py.truthy(data.quoteBars.containsKey(this._symbol))) {
      quoteBar = py.getItem(data.quoteBars, this._symbol);
      this.log(`${py.str(quoteBar.endTime)} :: ${quoteBar.close}`);
    }
    if (!this.portfolio.invested) {
      this.setHoldings(this._symbol, 1);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(py.format("{} {}", this.time, orderEvent.toString()));
  }
}
