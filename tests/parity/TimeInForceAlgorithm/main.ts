// Port of Algorithm.Python/TimeInForceAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TimeInForceAlgorithm.cs.
import * as py from '../_prelude/py';

export class TimeInForceAlgorithm extends QCAlgorithm {
  declare _dayOrderTicket1: any;
  declare _dayOrderTicket2: any;
  declare _expectedOrderStatuses: any;
  declare _gtcOrderTicket1: any;
  declare _gtcOrderTicket2: any;
  declare _gtdOrderTicket1: any;
  declare _gtdOrderTicket2: any;
  declare _symbol: any;

  // Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    // The default time in force setting for all orders is GoodTilCancelled (GTC),
    // uncomment this line to set a different time in force.
    // We currently only support GTC and DAY.
    // self.default_order_properties.time_in_force = TimeInForce.day
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._gtcOrderTicket1 = null;
    this._gtcOrderTicket2 = null;
    this._dayOrderTicket1 = null;
    this._dayOrderTicket2 = null;
    this._gtdOrderTicket1 = null;
    this._gtdOrderTicket2 = null;
    this._expectedOrderStatuses = new Map<any, any>();
  }

  // OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here.
  // Arguments:
  // data: Slice object keyed by symbol containing the stock data
  onData(data: Slice) {
    if (!this._gtcOrderTicket1) {
      this.defaultOrderProperties.timeInForce = TimeInForce.GoodTilCanceled;
      // this order will not be filled before the end of the backtest
      this._gtcOrderTicket1 = this.limitOrder(this._symbol, 10, 100);
      py.setItem(this._expectedOrderStatuses, this._gtcOrderTicket1.orderId, OrderStatus.Submitted);
      // this order will be filled before the end of the backtest
      this._gtcOrderTicket2 = this.limitOrder(this._symbol, 10, 160);
      py.setItem(this._expectedOrderStatuses, this._gtcOrderTicket2.orderId, OrderStatus.Filled);
    }
    if (!this._dayOrderTicket1) {
      this.defaultOrderProperties.timeInForce = TimeInForce.Day;
      // this order will not be filled before market close and will be canceled
      this._dayOrderTicket1 = this.limitOrder(this._symbol, 10, 140);
      py.setItem(this._expectedOrderStatuses, this._dayOrderTicket1.orderId, OrderStatus.Canceled);
      // this order will be filled before market close
      this._dayOrderTicket2 = this.limitOrder(this._symbol, 10, 180);
      py.setItem(this._expectedOrderStatuses, this._dayOrderTicket2.orderId, OrderStatus.Filled);
    }
    if (!this._gtdOrderTicket1) {
      this.defaultOrderProperties.timeInForce = TimeInForce.GoodTilDate(py.datetime(2013, 10, 10));
      // this order will not be filled before expiry and will be canceled
      this._gtdOrderTicket1 = this.limitOrder(this._symbol, 10, 100);
      py.setItem(this._expectedOrderStatuses, this._gtdOrderTicket1.orderId, OrderStatus.Canceled);
      // this order will be filled before expiry
      this._gtdOrderTicket2 = this.limitOrder(this._symbol, 10, 160);
      py.setItem(this._expectedOrderStatuses, this._gtdOrderTicket2.orderId, OrderStatus.Filled);
    }
  }

  // Order event handler. This handler will be called for all order events, including submissions, fills, cancellations.
  // This method can be called asynchronously, ensure you use proper locks on thread-unsafe objects
  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(`${py.str(this.time)} ${orderEvent}`);
  }

  // End of algorithm run event handler. This method is called at the end of a backtest or live trading operation.
  onEndOfAlgorithm() {
    let order: any;
    for (const [orderId, expectedStatus] of py.items(this._expectedOrderStatuses)) {
      order = this.transactions.getOrderById(orderId);
      if (!py.eq(order.status, expectedStatus)) {
        throw Object.assign(new Error(`Invalid status for order ${orderId} - Expected: ${expectedStatus}, actual: ${order.status}`), { name: "AssertionError" });
      }
    }
  }
}
