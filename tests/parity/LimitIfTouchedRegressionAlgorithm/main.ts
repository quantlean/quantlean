// Port of Algorithm.Python/LimitIfTouchedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LimitIfTouchedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class LimitIfTouchedRegressionAlgorithm extends QCAlgorithm {
  asynchronousOrders: any = false;
  declare _negative: any;
  declare _request: any;
  declare expectedEvents: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.addEquity("SPY");
    this.expectedEvents = py.deque(["Time: 10/10/2013 13:31:00 OrderID: 72 EventID: 399 Symbol: SPY Status: Filled Quantity: -1 FillQuantity: -1 FillPrice: $144.6434 LimitPrice: $144.3551 TriggerPrice: $143.61 OrderFee: 1 USD", "Time: 10/10/2013 15:57:00 OrderID: 73 EventID: 156 Symbol: SPY Status: Filled Quantity: -1 FillQuantity: -1 FillPrice: $145.6636 LimitPrice: $145.6434 TriggerPrice: $144.89 OrderFee: 1 USD", "Time: 10/11/2013 15:37:00 OrderID: 74 EventID: 380 Symbol: SPY Status: Filled Quantity: -1 FillQuantity: -1 FillPrice: $146.7185 LimitPrice: $146.6723 TriggerPrice: $145.92 OrderFee: 1 USD"], null);
  }

  onData(data: Slice) {
    let orderRequest: any;
    let newQuantity: any;
    if (py.truthy(data.containsKey("SPY"))) {
      if (py.len(this.transactions.getOpenOrders()) === 0) {
        this._negative = (py.day(this.time) < 9 ? 1 : -1);
        orderRequest = new SubmitOrderRequest(OrderType.LimitIfTouched, SecurityType.Equity, "SPY", (this._negative * 10), 0, (py.getItem(data, "SPY").price - this._negative), (py.getItem(data, "SPY").price - (0.25 * this._negative)), this.utcTime, `LIT - Quantity: ${(this._negative * 10)}`, undefined, undefined, this.asynchronousOrders);
        this._request = this.transactions.addOrder(orderRequest);
        return;
      }
      if (this._request != null) {
        if (this._request.quantity === 1) {
          this.transactions.cancelOpenOrders();
          this._request = null;
          return;
        }
        newQuantity = py.int((this._request.quantity - this._negative));
        this._request.updateQuantity(newQuantity, `LIT - Quantity: ${newQuantity}`);
        this._request.updateTriggerPrice(Extensions.roundToSignificantDigits(py.get(this._request, OrderField.TriggerPrice), 5));
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let expected: any;
    if (orderEvent.status === OrderStatus.Filled) {
      expected = this.expectedEvents.shift();
      if (py.str(orderEvent) !== expected) {
        throw Object.assign(new Error(`order_event ${orderEvent.id} differed from ${expected}. Actual ${orderEvent}`), { name: "AssertionError" });
      }
    }
  }

  onEndOfAlgorithm() {
    for (const ticket of this.transactions.getOrderTickets()) {
      if (!py.eq(ticket.submitRequest.asynchronous, this.asynchronousOrders)) {
        throw Object.assign(new Error("Expected all orders to have the same asynchronous flag as the algorithm."), { name: "AssertionError" });
      }
    }
  }
}
