// Port of Algorithm.Python/FutureStopMarketOrderOnExtendedHoursRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureStopMarketOrderOnExtendedHoursRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureStopMarketOrderOnExtendedHoursRegressionAlgorithm extends QCAlgorithm {
  _stopMarketTicket: any = null;
  declare _sp500EMini: any;
  declare bar: any;
  declare stopMarketOrders: any;
  declare stopPrice: any;

  // Keep newly created instance of stop_market_order
  // Initialize the Algorithm and Prepare Required Data
  initialize() {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2013, 10, 12);
    // Add mini SP500 future with extended Market hours flag
    this._sp500EMini = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, undefined, undefined, undefined, true);
    // Init new schedule event with params: every_day, 19:00:00 PM, what to do
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(19, 0), this.makeMarketAndStopMarketOrder.bind(this));
  }

  // This method opens 2 new orders by scheduler
  makeMarketAndStopMarketOrder() {
    if ((py.eq(py.dateOf(this.time), py.sub(py.dateOf(this.endDate), py.timedelta({ days: 1 }))) || !this._sp500EMini.mapped)) {
      return;
    }
    this.marketOrder(this._sp500EMini.mapped, 1);
    this._stopMarketTicket = this.stopMarketOrder(this._sp500EMini.mapped, -1, (this._sp500EMini.price * 1.1));
  }

  // New Data Event handler receiving all subscription data in a single event
  onData(slice: Slice) {
    if ((this._stopMarketTicket === null || this._stopMarketTicket.status !== OrderStatus.Submitted)) {
      return null as any;
    }
    this.stopPrice = py.get(this._stopMarketTicket, OrderField.StopPrice);
    this.bar = py.getItem(this.securities, this._stopMarketTicket.symbol).cache.getData();
    return null as any; // Python falls through to None
  }

  // On an order fill update the resulting information is passed to this method.
  onOrderEvent(orderEvent: OrderEvent) {
    let exchangeHours: any;
    if (this.transactions.getOrderById(orderEvent.orderId).type !== OrderType.StopMarket) {
      return null as any;
    }
    if (orderEvent.status === OrderStatus.Filled) {
      exchangeHours = this.marketHoursDatabase.getExchangeHours(this._sp500EMini.subscriptionDataConfig);
      // Validate, Exchange is opened explicitly
      if (!(py.truthy(exchangeHours.isOpen(orderEvent.utcTime, this._sp500EMini.isExtendedMarketHours)))) {
        throw Object.assign(new Error("The Exchange hours was closed, verify 'extended_market_hours' flag in Initialize() when added new security(ies)"), { name: "AssertionError" });
      }
    }
    return null as any; // Python falls through to None
  }

  onEndOfAlgorithm() {
    this.stopMarketOrders = this.transactions.getOrders((o: any) => o.type === OrderType.StopMarket);
    for (const o of py.iter(this.stopMarketOrders)) {
      if (o.status !== OrderStatus.Filled) {
        throw Object.assign(new Error("The Algorithms was not handled any StopMarketOrders"), { name: "AssertionError" });
      }
    }
  }
}
