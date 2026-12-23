// Port of Algorithm.Python/OneTriggersOtherOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OneTriggersOtherOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OneTriggersOtherOrderRegressionAlgorithm extends QCAlgorithm {
  declare _bac: any;
  declare _bacGrandChild: any;
  declare _fillOrder: any;
  declare _ibm: any;
  declare _ibmChild: any;
  declare _limitChild: any;
  declare _parent: any;
  declare _spy: any;
  declare _tickets: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._spy = this.addEquity("SPY", Resolution.Minute).symbol;
    this._ibm = this.addEquity("IBM", Resolution.Minute).symbol;
    this._bac = this.addEquity("BAC", Resolution.Minute).symbol;
    this._parent = null;
    this._tickets = null;
    this._fillOrder = [];
  }

  onData(slice: Slice) {
    let price: any;
    let expectedTickets: any;
    let contingencies: any;
    let child: any;
    let parent: any;
    if (this._parent == null) {
      if ((!py.truthy(slice.containsKey(this._spy)) || !py.truthy(slice.containsKey(this._ibm)) || !py.truthy(slice.containsKey(this._bac)))) {
        return;
      }
      price = py.getItem(this.securities, this._spy).price;
      this._parent = this.orderFactory.limitOrder(this._spy, 100, py.round((price * 0.999), 2), undefined, "Parent");
      this._bacGrandChild = this.orderFactory.marketOrder(this._bac, 20, undefined, "Grand child");
      this._ibmChild = this.orderFactory.marketOrder(this._ibm, 10, undefined, "Child").triggers(this._bacGrandChild);
      this._limitChild = this.orderFactory.limitOrder(this._spy, -50, py.round((price * 1.05), 2), undefined, "Independent child");
      this._tickets = this.oneTriggersOtherOrder(this._parent, [this._ibmChild, this._limitChild]);
      expectedTickets = [this._ticket(this._parent), this._ticket(this._ibmChild), this._ticket(this._bacGrandChild), this._ticket(this._limitChild)];
      if ((!py.eq(py.list(this._tickets).map((x: any) => x.orderId), py.list(expectedTickets).map((x: any) => x.orderId)) || py.any(py.gen(this._tickets, (x: any) => x.contingency.count !== 4)))) {
        throw new RegressionTestException("Unexpected order tickets");
      }
      // the IBM order is the child of a contingency and the parent of another one
      contingencies = this._ticket(this._ibmChild).contingency.links;
      child = py.list(contingencies).filter((x: any) => x.role === ContingencyRole.Child).map((x: any) => x);
      parent = py.list(contingencies).filter((x: any) => x.role === ContingencyRole.Parent).map((x: any) => x);
      if ((py.len(contingencies) !== 2 || py.any(py.gen(contingencies, (x: any) => x.type !== ContingencyType.OneTriggersOther)) || py.len(child) !== 1 || !py.eq(child[0].id, py.getItem(this._ticket(this._parent).contingency.links, 0).id) || py.len(parent) !== 1 || !py.eq(parent[0].id, py.getItem(this._ticket(this._bacGrandChild).contingency.links, 0).id) || py.getItem(this._ticket(this._limitChild).contingency.links, 0).role !== ContingencyRole.Child)) {
        throw new RegressionTestException("Unexpected contingencies");
      }
    }
    const tickets = this._tickets;
    if (this._ticket(this._parent).status !== OrderStatus.Filled) {
      if (py.any(py.gen(py.slice(tickets, 1), (x: any) => (!x.contingency.isWaitingForTrigger || x.status !== OrderStatus.Submitted)))) {
        throw new RegressionTestException("Expected all the orders to be held waiting for the parent to fill");
      }
    } else if (py.any(py.gen(tickets, (x: any) => x.contingency.isWaitingForTrigger))) {
      throw new RegressionTestException("Expected all the orders to be triggered once the parent filled");
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this._fillOrder.push(orderEvent.orderId);
    } else if (orderEvent.status === OrderStatus.Canceled) {
      throw new RegressionTestException(`Unexpected canceled order event, the triggered orders are independent: ${orderEvent}`);
    }
  }

  _getFillTime(ticket: OrderTicket) {
    return py.next(py.gen(ticket.orderEvents, (x: any) => x, (x: any) => (x.status === OrderStatus.Filled))).utcTime;
  }

  _ticket(request: SubmitOrderRequest) {
    return this.transactions.getOrderTicket(request.orderId);
  }

  onEndOfAlgorithm() {
    const expectedFillOrder = [this._ticket(this._parent).orderId, this._ticket(this._ibmChild).orderId, this._ticket(this._bacGrandChild).orderId];
    if (!py.eq(this._fillOrder, expectedFillOrder)) {
      throw new RegressionTestException(`Unexpected fill order: ${this._fillOrder}`);
    }
    // market orders fill right away once triggered
    const parentFillTime = this._getFillTime(this._ticket(this._parent));
    if ((!py.eq(this._getFillTime(this._ticket(this._ibmChild)), parentFillTime) || !py.eq(this._getFillTime(this._ticket(this._bacGrandChild)), parentFillTime))) {
      throw new RegressionTestException("Expected the market orders to fill once triggered");
    }
    if ((py.getItem(this.portfolio, this._spy).quantity !== 100 || py.getItem(this.portfolio, this._ibm).quantity !== 10 || py.getItem(this.portfolio, this._bac).quantity !== 20)) {
      throw new RegressionTestException("Unexpected holdings");
    }
    // the independent limit order is still working
    const openOrders = this.transactions.getOpenOrders();
    if ((py.len(openOrders) !== 1 || !py.eq(py.getItem(openOrders, 0).id, this._ticket(this._limitChild).orderId) || this._ticket(this._limitChild).contingency.isWaitingForTrigger || py.getItem(openOrders, 0).status !== OrderStatus.Submitted)) {
      throw new RegressionTestException("Expected the independent limit order to be still working");
    }
  }
}
