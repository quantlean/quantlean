// Port of Algorithm.Python/ShortableProviderOrdersRejectedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ShortableProviderOrdersRejectedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class RegressionTestShortableProvider extends LocalDiskShortableProvider {
  constructor() {
    super("testbrokerage");
  }
}

export class ShortableProviderOrdersRejectedRegressionAlgorithm extends QCAlgorithm {
  declare aig: any;
  declare initialized: any;
  declare invalidatedAllowedOrder: any;
  declare invalidatedNewOrderWithPortfolioHoldings: any;
  declare ordersAllowed: any;
  declare ordersDenied: any;
  declare spy: any;

  initialize() {
    this.ordersAllowed = [];
    this.ordersDenied = [];
    this.initialized = false;
    this.invalidatedAllowedOrder = false;
    this.invalidatedNewOrderWithPortfolioHoldings = false;
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 11);
    this.setCash(10000000);
    this.spy = this.addEquity("SPY", Resolution.Minute);
    this.aig = this.addEquity("AIG", Resolution.Minute);
    this.spy.setShortableProvider(new RegressionTestShortableProvider());
    this.aig.setShortableProvider(new RegressionTestShortableProvider());
  }

  onData(data: Slice) {
    let orderTicket: any;
    let response: any;
    let allowedOrder: any;
    let orderUpdate: any;
    let cancelResponse: any;
    let spyShares: any;
    if (!this.initialized) {
      this.handleOrder(this.limitOrder(this.spy.symbol, -1001, 10000)); // Should be canceled, exceeds the max shortable quantity
      orderTicket = this.limitOrder(this.spy.symbol, -1000, 10000);
      this.handleOrder(orderTicket); // Allowed, orders at or below 1000 should be accepted
      this.handleOrder(this.limitOrder(this.spy.symbol, -10, 0.01)); // Should be canceled, the total quantity we would be short would exceed the max shortable quantity.
      response = orderTicket.updateQuantity(-999); // should be allowed, we are reducing the quantity we want to short
      if (!response.isSuccess) {
        throw Object.assign(new Error("Order update should have succeeded!"), { name: "ValueError" });
      }
      this.initialized = true;
      return;
    }
    if (!this.invalidatedAllowedOrder) {
      if (py.len(this.ordersAllowed) !== 1) {
        throw Object.assign(new Error(`Expected 1 successful order, found: ${py.len(this.ordersAllowed)}`), { name: "AssertionError" });
      }
      if (py.len(this.ordersDenied) !== 2) {
        throw Object.assign(new Error(`Expected 2 failed orders, found: ${py.len(this.ordersDenied)}`), { name: "AssertionError" });
      }
      allowedOrder = this.ordersAllowed[0];
      orderUpdate = new UpdateOrderFields();
      orderUpdate.limitPrice = 0.01;
      orderUpdate.quantity = -1001;
      orderUpdate.tag = "Testing updating and exceeding maximum quantity";
      response = allowedOrder.update(orderUpdate);
      if (response.errorCode !== OrderResponseErrorCode.ExceedsShortableQuantity) {
        throw Object.assign(new Error(`Expected order to fail due to exceeded shortable quantity, found: ${response.errorCode}`), { name: "AssertionError" });
      }
      cancelResponse = allowedOrder.cancel();
      if (cancelResponse.isError) {
        throw Object.assign(new Error("Expected to be able to cancel open order after bad qty update"), { name: "AssertionError" });
      }
      this.invalidatedAllowedOrder = true;
      py.clear(this.ordersDenied);
      py.clear(this.ordersAllowed);
      return;
    }
    if (!this.invalidatedNewOrderWithPortfolioHoldings) {
      this.handleOrder(this.marketOrder(this.spy.symbol, -1000)); // Should succeed, no holdings and no open orders to stop this
      spyShares = py.getItem(this.portfolio, this.spy.symbol).quantity;
      if (!py.eq(spyShares, -1000)) {
        throw Object.assign(new Error(`Expected -1000 shares in portfolio, found: ${spyShares}`), { name: "AssertionError" });
      }
      this.handleOrder(this.limitOrder(this.spy.symbol, -1, 0.01)); // Should fail, portfolio holdings are at the max shortable quantity.
      if (py.len(this.ordersDenied) !== 1) {
        throw Object.assign(new Error(`Expected limit order to fail due to existing holdings, but found ${py.len(this.ordersDenied)} failures`), { name: "AssertionError" });
      }
      py.clear(this.ordersAllowed);
      py.clear(this.ordersDenied);
      this.handleOrder(this.marketOrder(this.aig.symbol, -1001));
      if (py.len(this.ordersAllowed) !== 1) {
        throw Object.assign(new Error(`Expected market order of -1001 BAC to not fail`), { name: "AssertionError" });
      }
      this.invalidatedNewOrderWithPortfolioHoldings = true;
    }
  }

  handleOrder(orderTicket: any) {
    if (orderTicket.submitRequest.status === OrderRequestStatus.Error) {
      this.ordersDenied.push(orderTicket);
      return;
    }
    this.ordersAllowed.push(orderTicket);
  }
}
