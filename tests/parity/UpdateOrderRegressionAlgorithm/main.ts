// Port of Algorithm.Python/UpdateOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UpdateOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class UpdateOrderRegressionAlgorithm extends QCAlgorithm {
  declare deltaQuantity: any;
  declare lastMonth: any;
  declare limitPercentage: any;
  declare limitPercentageDelta: any;
  declare orderTypesQueue: any;
  declare quantity: any;
  declare security: any;
  declare stopPercentage: any;
  declare stopPercentageDelta: any;
  declare tickets: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 1, 1); // Set Start Date
    this.setEndDate(2015, 1, 1); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    this.security = this.addEquity("SPY", Resolution.Daily);
    this.lastMonth = -1;
    this.quantity = 100;
    this.deltaQuantity = 10;
    this.stopPercentage = 0.025;
    this.stopPercentageDelta = 0.005;
    this.limitPercentage = 0.025;
    this.limitPercentageDelta = 0.005;
    const orderTypeEnum = [OrderType.Market, OrderType.Limit, OrderType.StopMarket, OrderType.StopLimit, OrderType.MarketOnOpen, OrderType.MarketOnClose, OrderType.TrailingStop];
    this.orderTypesQueue = new (Lean.type("QuantConnect.Util.CircularQueue`1"))(OrderType, orderTypeEnum);
    this.orderTypesQueue.circleCompleted.add(this.onCircleCompleted.bind(this));
    this.tickets = [];
  }

  /** Flip our signs when we've gone through all the order types */
  onCircleCompleted(sender: any, event: any): void {
    this.quantity *= -1;
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    let orderType: any;
    let isLong: any;
    let stopPrice: any;
    let limitPrice: any;
    let request: any;
    let ticket: any;
    let updateOrderFields: any;
    if (!py.truthy(data.bars.containsKey("SPY"))) {
      return;
    }
    if (!py.eq(py.month(this.time), this.lastMonth)) {
      orderType = this.orderTypesQueue.dequeue();
      this.log(py.format("\r\n--------------MONTH: {0}:: {1}", py.strftime(this.time, "%B"), orderType));
      this.lastMonth = py.month(this.time);
      this.log(py.format("ORDER TYPE:: {0}", orderType));
      isLong = this.quantity > 0;
      stopPrice = (py.truthy(isLong) ? ((1 + this.stopPercentage) * py.getItem(data, "SPY").high) : ((1 - this.stopPercentage) * py.getItem(data, "SPY").low));
      limitPrice = (py.truthy(isLong) ? ((1 - this.limitPercentage) * stopPrice) : ((1 + this.limitPercentage) * stopPrice));
      if (orderType === OrderType.Limit) {
        limitPrice = (!py.truthy(isLong) ? ((1 + this.limitPercentage) * py.getItem(data, "SPY").high) : ((1 - this.limitPercentage) * py.getItem(data, "SPY").low));
      }
      request = new SubmitOrderRequest(orderType, this.security.symbol.securityType, "SPY", this.quantity, stopPrice, limitPrice, 0, 0.01, true, this.utcTime, py.str(py.int(orderType)));
      ticket = this.transactions.addOrder(request);
      this.tickets.push(ticket);
    } else if (py.len(this.tickets) > 0) {
      ticket = py.at(this.tickets, -1);
      if ((py.day(this.time) > 8 && py.day(this.time) < 14)) {
        if ((py.len(ticket.updateRequests) === 0 && ticket.status !== OrderStatus.Filled)) {
          this.log(py.format("TICKET:: {0}", ticket));
          updateOrderFields = new UpdateOrderFields();
          updateOrderFields.quantity = (ticket.quantity + py.copysign(this.deltaQuantity, this.quantity));
          updateOrderFields.tag = py.format("Change quantity: {0}", py.day(this.time));
          ticket.update(updateOrderFields);
        }
      } else if ((py.day(this.time) > 13 && py.day(this.time) < 20)) {
        if ((py.len(ticket.updateRequests) === 1 && ticket.status !== OrderStatus.Filled)) {
          this.log(py.format("TICKET:: {0}", ticket));
          updateOrderFields = new UpdateOrderFields();
          updateOrderFields.limitPrice = (this.security.price * (1 - py.copysign(this.limitPercentageDelta, ticket.quantity)));
          updateOrderFields.stopPrice = (ticket.orderType !== OrderType.TrailingStop ? (this.security.price * (1 + py.copysign(this.stopPercentageDelta, ticket.quantity))) : null);
          updateOrderFields.tag = py.format("Change prices: {0}", py.day(this.time));
          ticket.update(updateOrderFields);
        }
      } else if ((py.len(ticket.updateRequests) === 2 && ticket.status !== OrderStatus.Filled)) {
        this.log(py.format("TICKET:: {0}", ticket));
        ticket.cancel(py.format("{0} and is still open!", py.day(this.time)));
        this.log(py.format("CANCELLED:: {0}", ticket.cancelRequest));
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    const order = this.transactions.getOrderById(orderEvent.orderId);
    const ticket = this.transactions.getOrderTicket(orderEvent.orderId);
    // order cancelations update CanceledTime
    if ((order.status === OrderStatus.Canceled && !py.eq(order.canceledTime, orderEvent.utcTime))) {
      throw Object.assign(new Error("Expected canceled order CanceledTime to equal canceled order event time."), { name: "ValueError" });
    }
    // fills update LastFillTime
    if (((order.status === OrderStatus.Filled || order.status === OrderStatus.PartiallyFilled) && !py.eq(order.lastFillTime, orderEvent.utcTime))) {
      throw Object.assign(new Error("Expected filled order LastFillTime to equal fill order event time."), { name: "ValueError" });
    }
    // check the ticket to see if the update was successfully processed
    if ((py.len(py.list(ticket.updateRequests).filter((ur: any) => (ur.response != null && ur.response.isSuccess)).map((ur: any) => ur)) > 0 && !py.eq(order.createdTime, this.utcTime) && order.lastUpdateTime == null)) {
      throw Object.assign(new Error("Expected updated order LastUpdateTime to equal submitted update order event time"), { name: "ValueError" });
    }
    if (orderEvent.status === OrderStatus.Filled) {
      this.log(py.format("FILLED:: {0} FILL PRICE:: {1}", this.transactions.getOrderById(orderEvent.orderId), orderEvent.fillPrice));
    } else {
      this.log(orderEvent.toString());
      this.log(py.format("TICKET:: {0}", ticket));
    }
  }
}
