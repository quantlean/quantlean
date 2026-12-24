// Port of Algorithm.Python/OrderTicketDemoAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OrderTicketDemoAlgorithm.cs.
import * as py from '../_prelude/py';

/** In this algorithm we submit/update/cancel each order type */
export class OrderTicketDemoAlgorithm extends QCAlgorithm {
  declare __openLimitOrders: any;
  declare __openMarketOnCloseOrders: any;
  declare __openMarketOnOpenOrders: any;
  declare __openStopLimitOrders: any;
  declare __openStopMarketOrders: any;
  declare __openTrailingStopOrders: any;
  declare spy: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    const equity = this.addEquity("SPY");
    this.spy = equity.symbol;
    this.__openMarketOnOpenOrders = [];
    this.__openMarketOnCloseOrders = [];
    this.__openLimitOrders = [];
    this.__openStopMarketOrders = [];
    this.__openStopLimitOrders = [];
    this.__openTrailingStopOrders = [];
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice) {
    // MARKET ORDERS
    this.marketOrders();
    // LIMIT ORDERS
    this.limitOrders();
    // STOP MARKET ORDERS
    this.stopMarketOrders();
    // STOP LIMIT ORDERS
    this.stopLimitOrders();
    // TRAILING STOP ORDERS
    this.trailingStopOrders();
    // MARKET ON OPEN ORDERS
    this.marketOnOpenOrders();
    // MARKET ON CLOSE ORDERS
    this.marketOnCloseOrders();
  }

  /**
   * MarketOrders are the only orders that are processed synchronously by default, so
   * they'll fill by the next line of code. This behavior equally applies to live mode.
   * You can opt out of this behavior by specifying the 'asynchronous' parameter as True.
   */
  marketOrders() {
    let newTicket: any;
    let response: any;
    if (py.truthy(this.timeIs(7, 9, 31))) {
      this.log("Submitting MarketOrder");
      // submit a market order to buy 10 shares, this function returns an OrderTicket object
      // we submit the order with asynchronous = False, so it blocks until it is filled
      newTicket = this.marketOrder(this.spy, 10, false);
      if (newTicket.status !== OrderStatus.Filled) {
        this.log("Synchronous market order was not filled synchronously!");
        this.quit();
      }
      // we can also submit the ticket asynchronously. In a backtest, we'll still perform the fill
      // before the next time events for your algorithm. here we'll submit the order asynchronously
      // and try to cancel it, sometimes it will, sometimes it will be filled first.
      newTicket = this.marketOrder(this.spy, 10, true);
      response = newTicket.cancel("Attempt to cancel async order");
      if (response.isSuccess) {
        this.log(py.format("Successfully canceled async market order: {0}", newTicket.orderId));
      } else {
        this.log(py.format("Unable to cancel async market order: {0}", response.errorCode));
      }
    }
  }

  /**
   * LimitOrders are always processed asynchronously. Limit orders are used to
   * set 'good' entry points for an order. For example, you may wish to go
   * long a stock, but want a good price, so can place a LimitOrder to buy with
   * a limit price below the current market price. Likewise the opposite is True
   * when selling, you can place a LimitOrder to sell with a limit price above the
   * current market price to get a better sale price.
   * You can submit requests to update or cancel the LimitOrder at any time.
   * The 'LimitPrice' for an order can be retrieved from the ticket using the
   * OrderTicket.get(OrderField) method, for example:
   * Code:
   *     current_limit_price = order_ticket.get(OrderField.LIMIT_PRICE)
   */
  limitOrders() {
    let close: any;
    let newTicket: any;
    let openOrders: any;
    let longOrder: any;
    let shortOrder: any;
    let newLongLimit: any;
    let newShortLimit: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(7, 12, 0))) {
      this.log("Submitting LimitOrder");
      // submit a limit order to buy 10 shares at .1% below the bar's close
      close = py.getItem(this.securities, this.spy.value).close;
      newTicket = this.limitOrder(this.spy, 10, (close * 0.999));
      this.__openLimitOrders.push(newTicket);
      // submit another limit order to sell 10 shares at .1% above the bar's close
      newTicket = this.limitOrder(this.spy, -10, (close * 1.001));
      this.__openLimitOrders.push(newTicket);
    }
    // when we submitted new limit orders we placed them into this list,
    // so while there are two entries they're still open and need processing
    if (py.len(this.__openLimitOrders) === 2) {
      openOrders = this.__openLimitOrders;
      // check if either is filled and cancel the other
      longOrder = py.getItem(openOrders, 0);
      shortOrder = py.getItem(openOrders, 1);
      if (py.truthy(this.checkPairOrdersForFills(longOrder, shortOrder))) {
        this.__openLimitOrders = [];
        return;
      }
      // if neither order has filled, bring in the limits by a penny
      newLongLimit = (py.get(longOrder, OrderField.LimitPrice) + 0.01);
      newShortLimit = (py.get(shortOrder, OrderField.LimitPrice) - 0.01);
      this.log(py.format("Updating limits - Long: {0:.2f} Short: {1:.2f}", newLongLimit, newShortLimit));
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.limitPrice = newLongLimit;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(longOrder.updateRequests) + 1));
      longOrder.update(updateOrderFields);
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.limitPrice = newShortLimit;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(shortOrder.updateRequests) + 1));
      shortOrder.update(updateOrderFields);
    }
  }

  /**
   * StopMarketOrders work in the opposite way that limit orders do.
   * When placing a long trade, the stop price must be above current
   * market price. In this way it's a 'stop loss' for a short trade.
   * When placing a short trade, the stop price must be below current
   * market price. In this way it's a 'stop loss' for a long trade.
   * You can submit requests to update or cancel the StopMarketOrder at any time.
   * The 'StopPrice' for an order can be retrieved from the ticket using the
   * OrderTicket.get(OrderField) method, for example:
   * Code:
   *     current_stop_price = order_ticket.get(OrderField.STOP_PRICE)
   */
  stopMarketOrders() {
    let close: any;
    let newTicket: any;
    let longOrder: any;
    let shortOrder: any;
    let newLongStop: any;
    let newShortStop: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(7, (12 + 4), 0))) {
      this.log("Submitting StopMarketOrder");
      // a long stop is triggered when the price rises above the value
      // so we'll set a long stop .25% above the current bar's close
      close = py.getItem(this.securities, this.spy.value).close;
      newTicket = this.stopMarketOrder(this.spy, 10, (close * 1.0025));
      this.__openStopMarketOrders.push(newTicket);
      // a short stop is triggered when the price falls below the value
      // so we'll set a short stop .25% below the current bar's close
      newTicket = this.stopMarketOrder(this.spy, -10, (close * 0.9975));
      this.__openStopMarketOrders.push(newTicket);
    }
    // when we submitted new stop market orders we placed them into this list,
    // so while there are two entries they're still open and need processing
    if (py.len(this.__openStopMarketOrders) === 2) {
      longOrder = this.__openStopMarketOrders[0];
      shortOrder = this.__openStopMarketOrders[1];
      if (py.truthy(this.checkPairOrdersForFills(longOrder, shortOrder))) {
        this.__openStopMarketOrders = [];
        return;
      }
      // if neither order has filled, bring in the stops by a penny
      newLongStop = (py.get(longOrder, OrderField.StopPrice) - 0.01);
      newShortStop = (py.get(shortOrder, OrderField.StopPrice) + 0.01);
      this.log(py.format("Updating stops - Long: {0:.2f} Short: {1:.2f}", newLongStop, newShortStop));
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.stopPrice = newLongStop;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(longOrder.updateRequests) + 1));
      longOrder.update(updateOrderFields);
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.stopPrice = newShortStop;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(shortOrder.updateRequests) + 1));
      shortOrder.update(updateOrderFields);
      this.log(py.format("Updated price - Long: {0} Short: {1}", py.get(longOrder, OrderField.StopPrice), py.get(shortOrder, OrderField.StopPrice)));
    }
  }

  /**
   * StopLimitOrders work as a combined stop and limit order. First, the
   * price must pass the stop price in the same way a StopMarketOrder works,
   * but then we're also guaranteed a fill price at least as good as the
   * limit price. This order type can be beneficial in gap down scenarios
   * where a StopMarketOrder would have triggered and given the not as beneficial
   * gapped down price, whereas the StopLimitOrder could protect you from
   * getting the gapped down price through prudent placement of the limit price.
   * You can submit requests to update or cancel the StopLimitOrder at any time.
   * The 'StopPrice' or 'LimitPrice' for an order can be retrieved from the ticket
   * using the OrderTicket.get(OrderField) method, for example:
   * Code:
   *     current_stop_price = order_ticket.get(OrderField.STOP_PRICE)
   *     current_limit_price = order_ticket.get(OrderField.LIMIT_PRICE)
   */
  stopLimitOrders() {
    let close: any;
    let newTicket: any;
    let longOrder: any;
    let shortOrder: any;
    let newLongStop: any;
    let newLongLimit: any;
    let newShortStop: any;
    let newShortLimit: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(8, 12, 1))) {
      this.log("Submitting StopLimitOrder");
      // a long stop is triggered when the price rises above the
      // value so we'll set a long stop .25% above the current bar's
      // close now we'll also be setting a limit, this means we are
      // guaranteed to get at least the limit price for our fills,
      // so make the limit price a little higher than the stop price
      close = py.getItem(this.securities, this.spy.value).close;
      newTicket = this.stopLimitOrder(this.spy, 10, (close * 1.001), (close - 0.03));
      this.__openStopLimitOrders.push(newTicket);
      // a short stop is triggered when the price falls below the
      // value so we'll set a short stop .25% below the current bar's
      // close now we'll also be setting a limit, this means we are
      // guaranteed to get at least the limit price for our fills,
      // so make the limit price a little softer than the stop price
      newTicket = this.stopLimitOrder(this.spy, -10, (close * 0.999), (close + 0.03));
      this.__openStopLimitOrders.push(newTicket);
    }
    // when we submitted new stop limit orders we placed them into this list,
    // so while there are two entries they're still open and need processing
    if (py.len(this.__openStopLimitOrders) === 2) {
      longOrder = this.__openStopLimitOrders[0];
      shortOrder = this.__openStopLimitOrders[1];
      if (py.truthy(this.checkPairOrdersForFills(longOrder, shortOrder))) {
        this.__openStopLimitOrders = [];
        return;
      }
      // if neither order has filled, bring the stops/limits in by a penny
      newLongStop = (py.get(longOrder, OrderField.StopPrice) - 0.01);
      newLongLimit = (py.get(longOrder, OrderField.LimitPrice) + 0.01);
      newShortStop = (py.get(shortOrder, OrderField.StopPrice) + 0.01);
      newShortLimit = (py.get(shortOrder, OrderField.LimitPrice) - 0.01);
      this.log(py.format("Updating stops  - Long: {0:.2f} Short: {1:.2f}", newLongStop, newShortStop));
      this.log(py.format("Updating limits - Long: {0:.2f}  Short: {1:.2f}", newLongLimit, newShortLimit));
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.stopPrice = newLongStop;
      updateOrderFields.limitPrice = newLongLimit;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(longOrder.updateRequests) + 1));
      longOrder.update(updateOrderFields);
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.stopPrice = newShortStop;
      updateOrderFields.limitPrice = newShortLimit;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(shortOrder.updateRequests) + 1));
      shortOrder.update(updateOrderFields);
    }
  }

  /**
   * TrailingStopOrders work the same way as StopMarketOrders, except
   * their stop price is adjusted to a certain amount, keeping it a certain
   * fixed distance from/to the market price, depending on the order direction,
   * which allows preserving profits and protecting against losses.
   * The stop price can be accessed just as with StopMarketOrders, and
   * the trailing amount can be accessed with the OrderTicket.get(OrderField), for example:
   * Code:
   *     current_trailing_amount = order_ticket.get(OrderField.STOP_PRICE)
   *     trailing_as_percentage = order_ticket.get[bool](OrderField.TRAILING_AS_PERCENTAGE)
   */
  trailingStopOrders() {
    let close: any;
    let stopPrice: any;
    let newTicket: any;
    let longOrder: any;
    let shortOrder: any;
    let longTrailingPercentage: any;
    let newLongTrailingPercentage: any;
    let shortTrailingPercentage: any;
    let newShortTrailingPercentage: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(7, 12, 0))) {
      this.log("Submitting TrailingStopOrder");
      // a long stop is triggered when the price rises above the
      // value so we'll set a long stop .25% above the current bar's
      close = py.getItem(this.securities, this.spy.value).close;
      stopPrice = (close * 1.0025);
      newTicket = this.trailingStopOrder(this.spy, 10, stopPrice, 0.0025, true);
      this.__openTrailingStopOrders.push(newTicket);
      // a short stop is triggered when the price falls below the
      // value so we'll set a short stop .25% below the current bar's
      stopPrice = (close * 0.9975);
      newTicket = this.trailingStopOrder(this.spy, -10, stopPrice, 0.0025, true);
      this.__openTrailingStopOrders.push(newTicket);
    } else if (py.len(this.__openTrailingStopOrders) === 2) {
      longOrder = this.__openTrailingStopOrders[0];
      shortOrder = this.__openTrailingStopOrders[1];
      if (py.truthy(this.checkPairOrdersForFills(longOrder, shortOrder))) {
        this.__openTrailingStopOrders = [];
        return;
      }
      // if neither order has filled in the last 5 minutes, bring in the trailing percentage by 0.01%
      if ((((py.sub(this.utcTime, longOrder.time).totalSeconds / 60) % 5) + 5) % 5 !== 0) {
        return;
      }
      longTrailingPercentage = py.get(longOrder, OrderField.TrailingAmount);
      newLongTrailingPercentage = Math.max((longTrailingPercentage - 0.0001), 0.0001);
      shortTrailingPercentage = py.get(shortOrder, OrderField.TrailingAmount);
      newShortTrailingPercentage = Math.max((shortTrailingPercentage - 0.0001), 0.0001);
      this.log(py.format("Updating trailing percentages - Long: {0:.3f} Short: {1:.3f}", newLongTrailingPercentage, newShortTrailingPercentage));
      updateOrderFields = new UpdateOrderFields();
      // we could change the quantity, but need to specify it
      // Quantity =
      updateOrderFields.trailingAmount = newLongTrailingPercentage;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(longOrder.updateRequests) + 1));
      longOrder.update(updateOrderFields);
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.trailingAmount = newShortTrailingPercentage;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(shortOrder.updateRequests) + 1));
      shortOrder.update(updateOrderFields);
    }
  }

  /**
   * MarketOnCloseOrders are always executed at the next market's closing price.
   * The only properties that can be updated are the quantity and order tag properties.
   */
  marketOnCloseOrders() {
    let qty: any;
    let newTicket: any;
    let ticket: any;
    let quantity: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(9, 12, 0))) {
      this.log("Submitting MarketOnCloseOrder");
      // open a new position or triple our existing position
      qty = py.getItem(this.portfolio, this.spy.value).quantity;
      qty = (qty === 0 ? 100 : (2 * qty));
      newTicket = this.marketOnCloseOrder(this.spy, qty);
      this.__openMarketOnCloseOrders.push(newTicket);
    }
    if ((py.len(this.__openMarketOnCloseOrders) === 1 && py.minute(this.time) === 59)) {
      ticket = this.__openMarketOnCloseOrders[0];
      // check for fills
      if (ticket.status === OrderStatus.Filled) {
        this.__openMarketOnCloseOrders = [];
        return;
      }
      quantity = (ticket.quantity + 1);
      this.log(py.format("Updating quantity  - New Quantity: {0}", quantity));
      // we can update the quantity and tag
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.quantity = quantity;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(ticket.updateRequests) + 1));
      ticket.update(updateOrderFields);
    }
    if (py.truthy(this.timeIs(py.day(this.endDate), (12 + 3), 45))) {
      this.log("Submitting MarketOnCloseOrder to liquidate end of algorithm");
      this.marketOnCloseOrder(this.spy, -py.getItem(this.portfolio, this.spy.value).quantity, undefined, "Liquidate end of algorithm");
    }
  }

  /**
   * MarketOnOpenOrders are always executed at the next
   * market's opening price. The only properties that can
   * be updated are the quantity and order tag properties.
   */
  marketOnOpenOrders() {
    let newTicket: any;
    let ticket: any;
    let quantity: any;
    let updateOrderFields: any;
    if (py.truthy(this.timeIs(8, (14 + 2), 0))) {
      this.log("Submitting MarketOnOpenOrder");
      // it's EOD, let's submit a market on open order to short even more!
      newTicket = this.marketOnOpenOrder(this.spy, 50);
      this.__openMarketOnOpenOrders.push(newTicket);
    }
    if ((py.len(this.__openMarketOnOpenOrders) === 1 && py.minute(this.time) === 59)) {
      ticket = this.__openMarketOnOpenOrders[0];
      // check for fills
      if (ticket.status === OrderStatus.Filled) {
        this.__openMarketOnOpenOrders = [];
        return;
      }
      quantity = (ticket.quantity + 1);
      this.log(py.format("Updating quantity  - New Quantity: {0}", quantity));
      // we can update the quantity and tag
      updateOrderFields = new UpdateOrderFields();
      updateOrderFields.quantity = quantity;
      updateOrderFields.tag = py.format("Update #{0}", (py.len(ticket.updateRequests) + 1));
      ticket.update(updateOrderFields);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    const order = this.transactions.getOrderById(orderEvent.orderId);
    this.log(py.format("{0}: {1}: {2}", this.time, order.type, orderEvent));
    if (orderEvent.quantity === 0) {
      throw Object.assign(new Error("OrderEvent quantity is Not expected to be 0, it should hold the current order Quantity"), { name: "AssertionError" });
    }
    if (!py.eq(orderEvent.quantity, order.quantity)) {
      throw Object.assign(new Error("OrderEvent quantity should hold the current order Quantity"), { name: "AssertionError" });
    }
    if (((order instanceof LimitOrder && orderEvent.limitPrice === 0) || (order instanceof StopLimitOrder && orderEvent.limitPrice === 0))) {
      throw Object.assign(new Error("OrderEvent LimitPrice is Not expected to be 0 for LimitOrder and StopLimitOrder"), { name: "AssertionError" });
    }
    if ((order instanceof StopMarketOrder && orderEvent.stopPrice === 0)) {
      throw Object.assign(new Error("OrderEvent StopPrice is Not expected to be 0 for StopMarketOrder"), { name: "AssertionError" });
    }
    // We can access the order ticket from the order event
    if (orderEvent.ticket == null) {
      throw Object.assign(new Error("OrderEvent Ticket was not set"), { name: "AssertionError" });
    }
    if (!py.eq(orderEvent.orderId, orderEvent.ticket.orderId)) {
      throw Object.assign(new Error("OrderEvent.ORDER_ID and order_event.ticket.order_id do not match"), { name: "AssertionError" });
    }
  }

  checkPairOrdersForFills(longOrder: any, shortOrder: any) {
    if (longOrder.status === OrderStatus.Filled) {
      this.log(py.format("{0}: Cancelling short order, long order is filled.", shortOrder.orderType));
      shortOrder.cancel("Long filled.");
      return true;
    }
    if (shortOrder.status === OrderStatus.Filled) {
      this.log(py.format("{0}: Cancelling long order, short order is filled.", longOrder.orderType));
      longOrder.cancel("Short filled");
      return true;
    }
    return false;
  }

  timeIs(day: any, hour: any, minute: any) {
    return (py.eq(py.day(this.time), day) && py.eq(py.hour(this.time), hour) && py.eq(py.minute(this.time), minute));
  }

  onEndOfAlgorithm() {
    const basicOrderTicketFilter = (x: any) => py.eq(x.symbol, this.spy);
    const filledOrders = this.transactions.getOrders((x: any) => x.status === OrderStatus.Filled);
    const orderTickets = this.transactions.getOrderTickets(basicOrderTicketFilter);
    const openOrders = this.transactions.getOpenOrders((x: any) => py.eq(x.symbol, this.spy));
    const openOrderTickets = this.transactions.getOpenOrderTickets(basicOrderTicketFilter);
    const remainingOpenOrders = this.transactions.getOpenOrdersRemainingQuantity(basicOrderTicketFilter);
    // The type returned by self.transactions.get_orders() is iterable and not a list
    // that's why we use sum() to get the size of the iterable object type
    const filledOrdersSize = py.sum(py.gen(filledOrders, (order: any) => 1));
    const orderTicketsSize = py.sum(py.gen(orderTickets, (ticket: any) => 1));
    const openOrderTicketsSize = py.sum(py.gen(openOrderTickets, (ticket: any) => 1));
    if (!((filledOrdersSize === 9 && orderTicketsSize === 12))) throw new Error("There were expected 9 filled orders and 12 order tickets");
    if (!(!((py.len(openOrders) || openOrderTicketsSize)))) throw new Error("No open orders or tickets were expected");
    if (!(!remainingOpenOrders)) throw new Error("No remaining quantity to be filled from open orders was expected");
    const spyOpenOrders = this.transactions.getOpenOrders(this.spy);
    const spyOpenOrderTickets = this.transactions.getOpenOrderTickets(this.spy);
    const spyOpenOrderTicketsSize = py.sum(py.gen(spyOpenOrderTickets, (tickets: any) => 1));
    const spyOpenOrdersRemainingQuantity = this.transactions.getOpenOrdersRemainingQuantity(this.spy);
    if (!(!((py.len(spyOpenOrders) || spyOpenOrderTicketsSize)))) throw new Error("No open orders or tickets were expected");
    if (!(!spyOpenOrdersRemainingQuantity)) throw new Error("No remaining quantity to be filled from open orders was expected");
    const defaultOrders = this.transactions.getOrders();
    const defaultOrderTickets = this.transactions.getOrderTickets();
    const defaultOpenOrders = this.transactions.getOpenOrders();
    const defaultOpenOrderTickets = this.transactions.getOpenOrderTickets();
    const defaultOpenOrdersRemaining = this.transactions.getOpenOrdersRemainingQuantity();
    const defaultOrdersSize = py.sum(py.gen(defaultOrders, (order: any) => 1));
    const defaultOrderTicketsSize = py.sum(py.gen(defaultOrderTickets, (ticket: any) => 1));
    const defaultOpenOrderTicketsSize = py.sum(py.gen(defaultOpenOrderTickets, (ticket: any) => 1));
    if (!((defaultOrdersSize === 12 && defaultOrderTicketsSize === 12))) throw new Error("There were expected 12 orders and 12 order tickets");
    if (!(!((py.len(defaultOpenOrders) || defaultOpenOrderTicketsSize)))) throw new Error("No open orders or tickets were expected");
    if (!(!defaultOpenOrdersRemaining)) throw new Error("No remaining quantity to be filled from open orders was expected");
  }
}
