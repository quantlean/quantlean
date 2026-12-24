// Port of Algorithm.Python/BracketOrderLimitEntryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BracketOrderLimitEntryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BracketOrderLimitEntryRegressionAlgorithm extends QCAlgorithm {
  declare _entry: any;
  declare _entryFillTime: any;
  declare _stopLoss: any;
  declare _symbol: any;
  declare _takeProfit: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._entry = null;
    this._takeProfit = null;
    this._stopLoss = null;
    this._entryFillTime = null;
  }

  onData(slice: Slice) {
    let price: any;
    let entryLinks: any;
    let stopLossLinks: any;
    let tickets: any;
    let openQuantity: any;
    if (this._entry == null) {
      price = py.getItem(this.securities, this._symbol).price;
      // the take profit and stop loss are held until the entry fills
      this._entry = this.orderFactory.limitOrder(this._symbol, 100, py.round((price * 0.999), 2), undefined, "Entry");
      this._takeProfit = this.orderFactory.limitOrder(this._symbol, -100, py.round((price * 1.004), 2), undefined, "Take profit");
      this._stopLoss = this.orderFactory.stopMarketOrder(this._symbol, -100, py.round((price * 0.99), 2), undefined, "Stop loss");
      this._entry.triggers(this.orderFactory.oneCancelsOther(this._takeProfit, this._stopLoss));
      // composed but not submitted yet: the contingency is already set, the set id is not
      entryLinks = this._entry.contingency.links;
      stopLossLinks = this._stopLoss.contingency.links;
      if ((this._entry.orderId > 0 || this._ticket(this._entry) != null || this._entry.contingency.id !== 0 || py.getItem(entryLinks, 0).role !== ContingencyRole.Parent || py.len(this._takeProfit.contingency.links) !== 2 || py.len(stopLossLinks) !== 2 || py.getItem(stopLossLinks, 1).type !== ContingencyType.OneCancelsOther)) {
        throw new RegressionTestException("Unexpected order request state before being submitted");
      }
      tickets = this.order(this._entry);
      if ((py.len(tickets) !== 3 || !py.eq(py.getItem(tickets, 0).orderId, this._entry.orderId) || !py.eq(py.getItem(tickets, 1).orderId, this._takeProfit.orderId) || !py.eq(py.getItem(tickets, 2).orderId, this._stopLoss.orderId) || this._entry.orderId <= 0 || py.next(py.gen(py.getItem(tickets, 1).contingency.links, (x: any) => x, (x: any) => (x.role == null))).type !== ContingencyType.OneCancelsOther)) {
        throw new RegressionTestException("Unexpected order tickets");
      }
      // an order request can only be submitted once
      try {
        this.order(this._entry);
        throw new RegressionTestException("Expected an exception when submitting an order request twice");
      } catch (e: any) {
      }
    }
    if (this._ticket(this._entry).status !== OrderStatus.Filled) {
      for (const child of [this._ticket(this._takeProfit), this._ticket(this._stopLoss)]) {
        if ((!child.contingency.isWaitingForTrigger || child.status !== OrderStatus.Submitted || child.quantityFilled !== 0)) {
          throw new RegressionTestException(`Expected the child order to be held waiting for the entry to fill: ${child}`);
        }
      }
      // held orders are not accounted as open quantity
      openQuantity = this.transactions.getOpenOrdersRemainingQuantity(this._symbol);
      if (openQuantity !== 100) {
        throw new RegressionTestException(`Expected the open orders remaining quantity to be 100 but was ${openQuantity}`);
      }
    }
  }

  _getTriggeredTime(ticket: OrderTicket) {
    return py.next(py.gen(ticket.contingency.links, (x: any) => x, (x: any) => (x.role === ContingencyRole.Child))).triggeredTime;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let triggeredTime: any;
    if (orderEvent.status !== OrderStatus.Filled) {
      return;
    }
    if (py.eq(orderEvent.orderId, this._ticket(this._entry).orderId)) {
      this._entryFillTime = orderEvent.utcTime;
    } else {
      triggeredTime = this._getTriggeredTime(orderEvent.ticket);
      if ((this._entryFillTime == null || !py.eq(triggeredTime, this._entryFillTime) || orderEvent.utcTime <= triggeredTime)) {
        throw new RegressionTestException(`Expected the exit order to fill after being triggered by the entry fill at ${this._entryFillTime}: ${orderEvent}`);
      }
    }
  }

  _ticket(request: SubmitOrderRequest) {
    return this.transactions.getOrderTicket(request.orderId);
  }

  onEndOfAlgorithm() {
    if (this._entryFillTime == null) {
      throw new RegressionTestException("Expected the entry order to be filled");
    }
    const exits = [this._ticket(this._takeProfit), this._ticket(this._stopLoss)];
    if ((py.len(py.list(exits).filter((x: any) => x.status === OrderStatus.Filled).map((x: any) => x)) !== 1 || py.len(py.list(exits).filter((x: any) => x.status === OrderStatus.Canceled).map((x: any) => x)) !== 1)) {
      throw new RegressionTestException("Expected one exit to fill and the other to be canceled");
    }
    if (py.any(py.gen(exits, (x: any) => (x.contingency.isWaitingForTrigger || !py.eq(this._getTriggeredTime(x), this._entryFillTime))))) {
      throw new RegressionTestException("Expected both exits to be triggered at the entry fill time");
    }
    if ((this.portfolio.invested || py.len(this.transactions.getOpenOrders()) !== 0)) {
      throw new RegressionTestException("Expected the position to be closed and no open orders");
    }
    // the orders keep their contingencies
    const order = this.transactions.getOrderById(this._ticket(this._stopLoss).orderId);
    if ((order.contingency == null || order.contingency.count !== 3 || py.len(order.contingency.links) !== 2)) {
      throw new RegressionTestException("Unexpected order contingencies");
    }
  }
}
