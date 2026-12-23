// Port of Algorithm.Python/StopLimitOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StopLimitOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic algorithm demonstrating how to place stop limit orders. */
export class StopLimitOrderRegressionAlgorithm extends QCAlgorithm {
  tolerance: any = 0.001;
  fastPeriod: any = 30;
  slowPeriod: any = 60;
  asynchronousOrders: any = false;
  declare _buyOrderTicket: any;
  declare _fast: any;
  declare _previousSlice: any;
  declare _sellOrderTicket: any;
  declare _slow: any;
  declare _symbol: any;

  initialize() {
    this.setStartDate(2013, 1, 1);
    this.setEndDate(2017, 1, 1);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Daily).symbol;
    this._fast = this.ema(this._symbol, this.fastPeriod, Resolution.Daily);
    this._slow = this.ema(this._symbol, this.slowPeriod, Resolution.Daily);
    this._buyOrderTicket = null;
    this._sellOrderTicket = null;
    this._previousSlice = null;
  }

  onData(slice: Slice) {
    let security: any;
    if (!py.truthy(this.isReady())) {
      return;
    }
    security = this.securities.get(this._symbol);
    if ((this._buyOrderTicket == null && py.truthy(this.trendIsUp()))) {
      this._buyOrderTicket = this.stopLimitOrder(this._symbol, 100, (security.high * 1.1), (security.high * 1.11), this.asynchronousOrders);
    } else if ((this._buyOrderTicket.status === OrderStatus.Filled && this._sellOrderTicket == null && py.truthy(this.trendIsDown()))) {
      this._sellOrderTicket = this.stopLimitOrder(this._symbol, -100, (security.low * 0.99), (security.low * 0.98), this.asynchronousOrders);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let order: any;
    let limitPrice: any;
    if (orderEvent.status === OrderStatus.Filled) {
      order = this.transactions.getOrderById(orderEvent.orderId);
      if (!order.stopTriggered) {
        throw Object.assign(new Error("StopLimitOrder StopTriggered should haven been set if the order filled."), { name: "AssertionError" });
      }
      if ((order.stopTriggeredTime == null || order.stopTriggeredTime > orderEvent.utcTime)) {
        throw Object.assign(new Error(`StopLimitOrder StopTriggeredTime should have been set before the fill. Time: ${order.stopTriggeredTime}`), { name: "AssertionError" });
      }
      if (orderEvent.direction === OrderDirection.Buy) {
        limitPrice = this._buyOrderTicket.get(OrderField.LimitPrice);
        if (orderEvent.fillPrice > limitPrice) {
          throw Object.assign(new Error(`Buy stop limit order should have filled with price less than or equal to the limit price ${limitPrice}. Fill price: ${orderEvent.fillPrice}`), { name: "AssertionError" });
        }
      } else {
        limitPrice = this._sellOrderTicket.get(OrderField.LimitPrice);
        if (orderEvent.fillPrice < limitPrice) {
          throw Object.assign(new Error(`Sell stop limit order should have filled with price greater than or equal to the limit price ${limitPrice}. Fill price: ${orderEvent.fillPrice}`), { name: "AssertionError" });
        }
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

  isReady() {
    return (this._fast.isReady && this._slow.isReady);
  }

  trendIsUp() {
    return (py.truthy(this.isReady()) && this._fast.current.value > (this._slow.current.value * (1 + this.tolerance)));
  }

  trendIsDown() {
    return (py.truthy(this.isReady()) && this._fast.current.value < (this._slow.current.value * (1 + this.tolerance)));
  }
}
