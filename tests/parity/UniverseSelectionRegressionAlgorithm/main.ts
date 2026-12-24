// Port of Algorithm.Python/UniverseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UniverseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class UniverseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare changes: any;
  declare delistedSymbols: any;

  initialize() {
    this.setStartDate(2014, 3, 22); // Set Start Date
    this.setEndDate(2014, 4, 7); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    // security that exists with no mappings
    this.addEquity("SPY", Resolution.Daily);
    // security that doesn't exist until half way in backtest (comes in as GOOCV)
    this.addEquity("GOOG", Resolution.Daily);
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse(this.coarseSelectionFunction.bind(this));
    this.delistedSymbols = [];
    this.changes = null;
  }

  coarseSelectionFunction(coarse: any) {
    return py.list(coarse).filter((c: any) => (c.symbol.value === "GOOG" || c.symbol.value === "GOOCV" || c.symbol.value === "GOOAV" || c.symbol.value === "GOOGL")).map((c: any) => c.symbol);
  }

  onData(data: Slice) {
    if (this.transactions.ordersCount === 0) {
      this.marketOrder("SPY", 100);
    }
    for (const kvp of py.iter(data.delistings)) {
      this.delistedSymbols.push(kvp.key);
    }
    if (this.changes == null) {
      return;
    }
    if (!(py.all(py.gen(this.changes.addedSecurities, (x: any) => data.bars.containsKey(x.symbol))))) {
      return;
    }
    for (const security of py.iter(this.changes.addedSecurities)) {
      this.log(py.format("{0}: Added Security: {1}", this.time, security.symbol));
      this.marketOnOpenOrder(security.symbol, 100);
    }
    for (const security of py.iter(this.changes.removedSecurities)) {
      this.log(py.format("{0}: Removed Security: {1}", this.time, security.symbol));
      if (!py.contains(this.delistedSymbols, security.symbol)) {
        this.log(py.format("Not in delisted: {0}:", security.symbol));
        this.marketOnOpenOrder(security.symbol, -100);
      }
    }
    this.changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this.changes = changes;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Submitted) {
      this.log(py.format("{0}: Submitted: {1}", this.time, this.transactions.getOrderById(orderEvent.orderId)));
    }
    if (orderEvent.status === OrderStatus.Filled) {
      this.log(py.format("{0}: Filled: {1}", this.time, this.transactions.getOrderById(orderEvent.orderId)));
    }
  }
}
