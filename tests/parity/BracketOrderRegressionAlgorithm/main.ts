// Port of Algorithm.Python/BracketOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BracketOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class BracketOrderRegressionAlgorithm extends QCAlgorithm {
  declare _orderEvents: any;
  declare _symbol: any;
  declare _tickets: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._tickets = null;
    this._orderEvents = [];
  }

  onData(slice: Slice) {
    let entry: any;
    let takeProfit: any;
    let stopLoss: any;
    let contingency: any;
    let contingencies: any;
    let triggered: any;
    let member: any;
    if (this._tickets != null) {
      return;
    }
    const price = py.getItem(this.securities, this._symbol).price;
    this._tickets = this.bracketOrder(this._symbol, 100, (price * 1.005), (price * 0.995), undefined, undefined, "Bracket");
    if (py.len(this._tickets) !== 3) {
      throw new RegressionTestException(`Expected 3 order tickets, but got ${py.len(this._tickets)}`);
    }
    [entry, takeProfit, stopLoss] = this._tickets;
    if ((entry.orderType !== OrderType.Market || entry.status !== OrderStatus.Filled)) {
      throw new RegressionTestException(`Expected the market entry order to be filled: ${entry}`);
    }
    if ((takeProfit.orderType !== OrderType.Limit || !py.eq(takeProfit.quantity, -100) || stopLoss.orderType !== OrderType.StopMarket || !py.eq(stopLoss.quantity, -100))) {
      throw new RegressionTestException("Unexpected take profit and stop loss orders");
    }
    const orderIds = py.sorted(py.list(this._tickets).map((x: any) => x.orderId), null);
    for (const ticket of py.iter(this._tickets)) {
      contingency = ticket.contingency;
      if ((contingency == null || contingency.count !== 3 || !py.eq(py.sorted(contingency.orderIds, null), orderIds))) {
        throw new RegressionTestException(`Unexpected contingency for order ${ticket.orderId}`);
      }
    }
    const entryContingencies = entry.contingency.links;
    const parent = py.getItem(entryContingencies, 0);
    if ((py.len(entryContingencies) !== 1 || parent.type !== ContingencyType.OneTriggersOther || parent.role !== ContingencyRole.Parent)) {
      throw new RegressionTestException("Unexpected entry contingencies");
    }
    for (const child of [takeProfit, stopLoss]) {
      contingencies = child.contingency.links;
      // the entry already filled so they should have been triggered and be working
      triggered = py.list(contingencies).filter((c: any) => (c.type === ContingencyType.OneTriggersOther && c.role === ContingencyRole.Child && py.eq(c.id, parent.id) && c.triggered && py.eq(c.triggeredTime, this.utcTime))).map((c: any) => c);
      member = py.list(contingencies).filter((c: any) => (c.type === ContingencyType.OneCancelsOther && c.role == null)).map((c: any) => c);
      if ((child.contingency.isWaitingForTrigger || child.status !== OrderStatus.Submitted || py.len(contingencies) !== 2 || py.len(triggered) !== 1 || py.len(member) !== 1)) {
        throw new RegressionTestException(`Unexpected child order state: ${child}`);
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this._orderEvents.push(orderEvent);
  }

  onEndOfAlgorithm() {
    if (this._tickets == null) {
      throw new RegressionTestException("The bracket order was never submitted");
    }
    const exits = py.slice(this._tickets, 1);
    const filled = py.list(exits).filter((x: any) => x.status === OrderStatus.Filled).map((x: any) => x);
    const canceled = py.list(exits).filter((x: any) => x.status === OrderStatus.Canceled).map((x: any) => x);
    if ((py.len(filled) !== 1 || py.len(canceled) !== 1)) {
      throw new RegressionTestException("Expected one exit to fill and the other to be canceled");
    }
    if (this.portfolio.invested) {
      throw new RegressionTestException("Expected the position to be closed by the bracket exit");
    }
    // the sibling is canceled right after the fill
    const fillIndex = py.next(py.list(py.enumerate(this._orderEvents)).filter(([i, x]: any) => (py.eq(x.orderId, filled[0].orderId) && x.status === OrderStatus.Filled)).map(([i, x]: any) => i));
    const cancelEvent = this._orderEvents[(fillIndex + 1)];
    if ((!py.eq(cancelEvent.orderId, canceled[0].orderId) || cancelEvent.status !== OrderStatus.Canceled || !py.eq(cancelEvent.utcTime, py.getItem(this._orderEvents, fillIndex).utcTime))) {
      throw new RegressionTestException(`Expected the sibling to be canceled right after the fill, but was: ${cancelEvent}`);
    }
    if (py.len(this.transactions.getOpenOrders()) !== 0) {
      throw new RegressionTestException("Unexpected open orders");
    }
  }
}
