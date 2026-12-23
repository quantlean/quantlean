// Port of Algorithm.Python/DelistingEventsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/DelistingEventsAlgorithm.cs.
import * as py from '../_prelude/py';

export class DelistingEventsAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2007, 5, 15); // Set Start Date
    this.setEndDate(2007, 5, 25); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.addEquity("AAA.1", Resolution.Daily);
    this.addEquity("SPY", Resolution.Daily);
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    let symbol: any;
    let value: any;
    if (this.transactions.ordersCount === 0) {
      this.setHoldings("AAA.1", 1);
      this.debug("Purchased stock");
    }
    for (const kvp of py.iter(data.bars)) {
      symbol = kvp.key;
      value = kvp.value;
      this.log(py.format("OnData(Slice): {0}: {1}: {2}", this.time, symbol, value.close));
    }
    // the slice can also contain delisting data: data.delistings is a dictionary string->Delisting
    const aaa = py.getItem(this.securities, "AAA.1");
    if ((aaa.isDelisted && aaa.isTradable)) {
      throw Object.assign(new Error("Delisted security must NOT be tradable"), { name: "AssertionError" });
    }
    if ((!aaa.isDelisted && !aaa.isTradable)) {
      throw Object.assign(new Error("Securities must be marked as tradable until they're delisted or removed from the universe"), { name: "AssertionError" });
    }
    for (const kvp of py.iter(data.delistings)) {
      symbol = kvp.key;
      value = kvp.value;
      if (value.type === DelistingType.Warning) {
        this.log(py.format("OnData(Delistings): {0}: {1} will be delisted at end of day today.", this.time, symbol));
        // liquidate on delisting warning
        this.setHoldings(symbol, 0);
      }
      if (value.type === DelistingType.Delisted) {
        this.log(py.format("OnData(Delistings): {0}: {1} has been delisted.", this.time, symbol));
        // fails because the security has already been delisted and is no longer tradable
        this.setHoldings(symbol, 1);
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.log(py.format("OnOrderEvent(OrderEvent): {0}: {1}", this.time, orderEvent));
  }
}
