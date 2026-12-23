// Port of Algorithm.Python/OrderTicketAssignmentDemoAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OrderTicketAssignmentDemoAlgorithm.cs.
import * as py from '../_prelude/py';

/** Demonstration on how to access order tickets right after placing an order. */
export class OrderTicketAssignmentDemoAlgorithm extends QCAlgorithm {
  declare _symbol: any;
  declare ticket: any;
  declare tradeCount: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY").symbol;
    this.tradeCount = 0;
    this.consolidate(this._symbol, py.timedelta({ hours: 1 }), this.hourConsolidator.bind(this));
  }

  hourConsolidator(bar: TradeBar) {
    this.ticket = null;
    this.ticket = this.marketOrder(this._symbol, 1, true);
    this.debug(`${py.str(this.time)}: Buy: Price ${bar.price}, order_id: ${this.ticket.orderId}`);
    this.tradeCount += 1;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    const ticket = orderEvent.ticket;
    if (ticket == null) {
      throw Object.assign(new Error("Expected order ticket in order event to not be null"), { name: "AssertionError" });
    }
    if ((orderEvent.status === OrderStatus.Submitted && this.ticket != null)) {
      throw Object.assign(new Error("Field self.ticket not expected no be assigned on the first order event"), { name: "AssertionError" });
    }
    this.debug(ticket.toString());
  }

  onEndOfAlgorithm() {
    if ((!this.portfolio.invested || !py.eq(this.tradeCount, this.transactions.ordersCount))) {
      throw Object.assign(new Error(`Expected the portfolio to have holdings and to have ${this.tradeCount} trades, but had ${this.transactions.ordersCount}`), { name: "AssertionError" });
    }
  }
}
