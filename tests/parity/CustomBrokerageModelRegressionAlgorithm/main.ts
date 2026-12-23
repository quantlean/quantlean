// Port of Algorithm.Python/CustomBrokerageModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomBrokerageModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomBrokerageModelRegressionAlgorithm extends QCAlgorithm {
  declare aigTicket: any;
  declare spyTicket: any;
  declare updateRequestSubmitted: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setBrokerageModel(new CustomBrokerageModel());
    this.addEquity("SPY", Resolution.Daily);
    this.addEquity("AIG", Resolution.Daily);
    this.updateRequestSubmitted = false;
    if (!py.eq(this.brokerageModel.defaultMarkets.get(SecurityType.Equity), Market.USA)) {
      throw Object.assign(new Error(`The default market for Equity should be ${Market.USA}`), { name: "AssertionError" });
    }
    if (!py.eq(this.brokerageModel.defaultMarkets.get(SecurityType.Crypto), Market.Binance)) {
      throw Object.assign(new Error(`The default market for Crypto should be ${Market.Binance}`), { name: "AssertionError" });
    }
  }

  onData(slice: Slice) {
    if (!this.portfolio.invested) {
      this.marketOrder("SPY", 100.0);
      this.aigTicket = this.marketOrder("AIG", 100.0);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let spyTicket: any;
    let updateOrderFields: any;
    spyTicket = this.transactions.getOrderTicket(orderEvent.orderId);
    if (this.updateRequestSubmitted === false) {
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.quantity = (spyTicket.quantity + 10);
      spyTicket.update(updateOrderFields);
      this.spyTicket = spyTicket;
      this.updateRequestSubmitted = true;
    }
  }

  onEndOfAlgorithm() {
    let submitExpectedMessage: any;
    let updateExpectedMessage: any;
    submitExpectedMessage = "BrokerageModel declared unable to submit order: [2] Information - Code:  - Symbol AIG can not be submitted";
    if (!py.eq(this.aigTicket.submitRequest.response.errorMessage, submitExpectedMessage)) {
      throw Object.assign(new Error(`Order with ID: ${this.aigTicket.orderId} should not have submitted symbol AIG`), { name: "AssertionError" });
    }
    updateExpectedMessage = "OrderID: 1 Information - Code:  - This order can not be updated";
    if (!py.eq(py.getItem(this.spyTicket.updateRequests, 0).response.errorMessage, updateExpectedMessage)) {
      throw Object.assign(new Error(`Order with ID: ${this.spyTicket.orderId} should have been updated`), { name: "AssertionError" });
    }
  }
}

export class CustomBrokerageModel extends DefaultBrokerageModel {
  defaultMarkets: any = new Map([[SecurityType.Equity, Market.USA], [SecurityType.Crypto, Market.Binance]]);

  canSubmitOrder(security: Security, order: Order, message: BrokerageMessageEvent): [boolean, BrokerageMessageEvent | null] {
    if (security.symbol.value === "AIG") {
      message = new BrokerageMessageEvent(BrokerageMessageType.Information, "", "Symbol AIG can not be submitted");
      return [false, message];
    }
    return [true, null];
  }

  canUpdateOrder(security: Security, order: Order, request: UpdateOrderRequest, message: BrokerageMessageEvent): [boolean, BrokerageMessageEvent | null] {
    message = new BrokerageMessageEvent(BrokerageMessageType.Information, "", "This order can not be updated");
    return [false, message];
  }
}
