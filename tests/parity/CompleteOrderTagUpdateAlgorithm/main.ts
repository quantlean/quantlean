// Port of Algorithm.Python/CompleteOrderTagUpdateAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CompleteOrderTagUpdateAlgorithm.cs.
import * as py from '../_prelude/py';

export class CompleteOrderTagUpdateAlgorithm extends QCAlgorithm {
  _tagAfterFill: any = "This is the tag set after order was filled.";
  _tagAfterCanceled: any = "This is the tag set after order was canceled.";
  declare _limitOrderTicket: any;
  declare _marketOrderTicket: any;
  declare _quantity: any;
  declare _spy: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._spy = this.addEquity("SPY", Resolution.Minute).symbol;
    this._marketOrderTicket = null;
    this._limitOrderTicket = null;
    this._quantity = 100;
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      if (this._limitOrderTicket == null) {
        this._limitOrderTicket = this.limitOrder(this._spy, 100, (py.getItem(this.securities, this._spy).price * 0.1));
        this._limitOrderTicket.cancel();
      } else {
        this.buy(this._spy, this._quantity);
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Canceled) {
      if ((!this._limitOrderTicket || !py.eq(orderEvent.orderId, this._limitOrderTicket.orderId))) {
        throw Object.assign(new Error("The only canceled order should have been the limit order."), { name: "AssertionError" });
      }
      // update canceled order tag
      this.updateOrderTag(this._limitOrderTicket, this._tagAfterCanceled, "Error updating order tag after canceled");
    } else if (orderEvent.status === OrderStatus.Filled) {
      this._marketOrderTicket = py.list(this.transactions.getOrderTickets((x: any) => x.orderType === OrderType.Market))[0];
      if ((!this._marketOrderTicket || !py.eq(orderEvent.orderId, this._marketOrderTicket.orderId))) {
        throw Object.assign(new Error("The only filled order should have been the market order."), { name: "AssertionError" });
      }
      // update filled order tag
      this.updateOrderTag(this._marketOrderTicket, this._tagAfterFill, "Error updating order tag after fill");
    }
  }

  onEndOfAlgorithm() {
    this.assertOrderTagUpdate(this._marketOrderTicket, this._tagAfterFill, "filled");
    if ((!py.eq(this._marketOrderTicket.quantity, this._quantity) || !py.eq(this._marketOrderTicket.quantityFilled, this._quantity))) {
      throw Object.assign(new Error("The market order quantity should not have been updated."), { name: "AssertionError" });
    }
    // check the canceled order
    this.assertOrderTagUpdate(this._limitOrderTicket, this._tagAfterCanceled, "canceled");
  }

  assertOrderTagUpdate(ticket: OrderTicket, expectedTag: string, orderAction: string) {
    if (ticket == null) {
      throw Object.assign(new Error(`The order ticket was not set for the ${orderAction} order`), { name: "AssertionError" });
    }
    if (!py.eq(ticket.tag, expectedTag)) {
      throw Object.assign(new Error(`Order ticket tag was not updated after order was ${orderAction}`), { name: "AssertionError" });
    }
    const order = this.transactions.getOrderById(ticket.orderId);
    if (!py.eq(order.tag, expectedTag)) {
      throw Object.assign(new Error(`Order tag was not updated after order was ${orderAction}`), { name: "AssertionError" });
    }
  }

  updateOrderTag(ticket: OrderTicket, tag: string, errorMessagePrefix: string) {
    const updateFields = new UpdateOrderFields();
    updateFields.tag = tag;
    const response = ticket.update(updateFields);
    if (response.isError) {
      throw Object.assign(new Error(`${errorMessagePrefix}: ${response.errorMessage}`), { name: "AssertionError" });
    }
  }
}
