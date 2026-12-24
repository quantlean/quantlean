// Port of Algorithm.Python/OneCancelsOtherOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OneCancelsOtherOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OneCancelsOtherOrderRegressionAlgorithm extends QCAlgorithm {
  declare _completedSets: any;
  declare _contingentOrderSetIds: any;
  declare _symbol: any;
  declare _tickets: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._tickets = null;
    this._completedSets = 0;
    this._contingentOrderSetIds = new Set();
  }

  onData(slice: Slice) {
    let contingencies: any;
    if (this._tickets != null) {
      if (py.any(py.gen(this._tickets, (x: any) => py.contains([OrderStatus.Filled, OrderStatus.Canceled, OrderStatus.Invalid], x.status)))) {
        this._assertCompletedSet();
        this._tickets = null;
      }
      return;
    }
    if ((this.portfolio.invested || py.len(this.transactions.getOpenOrders()) !== 0)) {
      throw new RegressionTestException("Expected no position nor open orders before submitting a new set of orders");
    }
    this.marketOrder(this._symbol, 100);
    const price = py.getItem(this.securities, this._symbol).price;
    this._tickets = this.oneCancelsOtherOrder([this.orderFactory.limitOrder(this._symbol, -100, (price * 1.003), undefined, "Take Profit"), this.orderFactory.stopMarketOrder(this._symbol, -100, (price * 0.997), undefined, "Stop Loss"), this.orderFactory.stopLimitOrder(this._symbol, -100, (price * 0.99), (price * 0.98), undefined, "Far Stop Loss")]);
    if (py.len(this._tickets) !== 3) {
      throw new RegressionTestException(`Expected 3 order tickets, but got ${py.len(this._tickets)}`);
    }
    const expectedContingencyId = py.getItem(py.getItem(this._tickets, 0).contingency.links, 0).id;
    for (const ticket of py.iter(this._tickets)) {
      contingencies = ticket.contingency.links;
      if ((ticket.contingency.isWaitingForTrigger || ticket.status !== OrderStatus.Submitted || ticket.contingency.count !== 3 || py.len(contingencies) !== 1 || py.getItem(contingencies, 0).type !== ContingencyType.OneCancelsOther || py.getItem(contingencies, 0).role != null || !py.eq(py.getItem(contingencies, 0).id, expectedContingencyId))) {
        throw new RegressionTestException(`Unexpected order state: ${ticket}`);
      }
    }
    const setId = py.getItem(this._tickets, 0).contingency.id;
    if (py.contains(this._contingentOrderSetIds, setId)) {
      throw new RegressionTestException("Expected a new contingent order set id for each set of orders");
    }
    this._contingentOrderSetIds.add(setId);
    // at most one of them will fill
    const openQuantity = this.transactions.getOpenOrdersRemainingQuantity(this._symbol);
    if (!py.eq(openQuantity, -100)) {
      throw new RegressionTestException(`Expected the open orders remaining quantity to be -100 but was ${openQuantity}`);
    }
  }

  _assertCompletedSet() {
    let cancelEvent: any;
    const canceled = py.list(this._tickets).filter((x: any) => x.status === OrderStatus.Canceled).map((x: any) => x);
    if ((py.len(py.list(this._tickets).filter((x: any) => x.status === OrderStatus.Filled).map((x: any) => x)) !== 1 || py.len(canceled) !== 2)) {
      throw new RegressionTestException("Expected one order to fill and the others to be canceled");
    }
    for (const ticket of canceled) {
      cancelEvent = py.next(py.gen(ticket.orderEvents, (x: any) => x, (x: any) => (x.status === OrderStatus.Canceled)));
      if (!py.contains(cancelEvent.message, "Contingent sibling order")) {
        throw new RegressionTestException(`Unexpected cancel event message: ${cancelEvent.message}`);
      }
    }
    if (this.portfolio.invested) {
      throw new RegressionTestException("Expected the position to be closed");
    }
    this._completedSets += 1;
  }

  onEndOfAlgorithm() {
    if (this._completedSets < 2) {
      throw new RegressionTestException(`Expected at least 2 completed sets of orders but got ${this._completedSets}`);
    }
  }
}
