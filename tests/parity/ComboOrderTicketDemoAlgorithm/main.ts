// Port of Algorithm.Python/ComboOrderTicketDemoAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ComboOrderTicketDemoAlgorithm.cs.
import * as py from '../_prelude/py';

export class ComboOrderTicketDemoAlgorithm extends QCAlgorithm {
  declare _openLegLimitOrders: any;
  declare _openLimitOrders: any;
  declare _openMarketOrders: any;
  declare _optionSymbol: any;
  declare _orderLegs: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const equity = this.addEquity("GOOG", undefined, undefined, true, 4);
    const option = this.addOption(equity.symbol, undefined, undefined, true);
    this._optionSymbol = option.symbol;
    option.setFilter((u: any) => u.standardsOnly().strikes(-2, +2).expiration(0, 180));
    this._openMarketOrders = [];
    this._openLegLimitOrders = [];
    this._openLimitOrders = [];
    this._orderLegs = null;
  }

  onData(data: Slice) {
    let chain: any;
    let callContracts: any;
    let callContractsByExpiry: any;
    let quantities: any;
    let leg: any;
    if (this._orderLegs == null) {
      if (py.truthy(this.isMarketOpen(this._optionSymbol))) {
        chain = py.get(data.optionChains, this._optionSymbol);
        if (py.truthy(chain)) {
          callContracts = py.list(chain).filter((contract: any) => contract.right === OptionRight.Call).map((contract: any) => contract);
          callContractsByExpiry = py.list(py.groupby(callContracts, (x: any) => x.expiry)).map(([key, group]: any) => [key, py.list(group)]);
          callContractsByExpiry.splice(0, callContractsByExpiry.length, ...py.sorted(callContractsByExpiry, (x: any) => py.getItem(x, 0), false));
          callContracts = py.getItem(callContractsByExpiry[0], 1);
          callContracts.splice(0, callContracts.length, ...py.sorted(callContracts, (x: any) => x.strike, false));
          if (py.len(callContracts) < 3) {
            return;
          }
          quantities = [1, -2, 1];
          this._orderLegs = [];
          for (const [i, contract] of py.enumerate(py.slice(callContracts, null, 3))) {
            leg = Leg.create(contract.symbol, quantities[i]);
            this._orderLegs.push(leg);
          }
        }
      }
    } else {
      this.comboMarketOrders();
      // COMBO LIMIT ORDERS
      this.comboLimitOrders();
      // COMBO LEG LIMIT ORDERS
      this.comboLegLimitOrders();
    }
  }

  comboMarketOrders() {
    let tickets: any;
    let response: any;
    if ((py.len(this._openMarketOrders) !== 0 || this._orderLegs == null)) {
      return;
    }
    this.log("Submitting combo market orders");
    tickets = this.comboMarketOrder(this._orderLegs, 2, false);
    this._openMarketOrders.push(...py.list(tickets));
    tickets = this.comboMarketOrder(this._orderLegs, 2, true);
    this._openMarketOrders.push(...py.list(tickets));
    for (const ticket of py.iter(tickets)) {
      response = ticket.cancel("Attempt to cancel combo market order");
      if (response.isSuccess) {
        throw Object.assign(new Error(("Combo market orders should fill instantly, they should not be cancelable in backtest mode: " + response.orderId)), { name: "AssertionError" });
      }
    }
  }

  comboLimitOrders() {
    let currentPrice: any;
    let tickets: any;
    let combo1: any;
    let combo2: any;
    let ticket: any;
    let newLimit: any;
    let fields: any;
    if (py.len(this._openLimitOrders) === 0) {
      this.log("Submitting ComboLimitOrder");
      currentPrice = py.sum(py.list(this._orderLegs).map((leg: any) => (leg.quantity * py.getItem(this.securities, leg.symbol).close)));
      tickets = this.comboLimitOrder(this._orderLegs, 2, (currentPrice + 1.5));
      this._openLimitOrders.push(...py.list(tickets));
      // These won't fill, we will test cancel with this
      tickets = this.comboLimitOrder(this._orderLegs, -2, (currentPrice + 3));
      this._openLimitOrders.push(...py.list(tickets));
    } else {
      combo1 = py.slice(this._openLimitOrders, null, py.len(this._orderLegs));
      combo2 = py.slice(this._openLimitOrders, -py.len(this._orderLegs));
      // check if either is filled and cancel the other
      if (py.truthy(this.checkGroupOrdersForFills(combo1, combo2))) {
        return;
      }
      // if neither order has filled, bring in the limits by a penny
      ticket = combo1[0];
      newLimit = py.round((py.get(ticket, OrderField.LimitPrice) + 0.01), 2);
      this.debug(`Updating limits - Combo 1 ${ticket.orderId}: ${py.fmt(newLimit, ".2f")}`);
      fields = new UpdateOrderFields();
      fields.limitPrice = newLimit;
      fields.tag = `Update #${py.str((py.len(ticket.updateRequests) + 1))}`;
      ticket.update(fields);
      ticket = combo2[0];
      newLimit = py.round((py.get(ticket, OrderField.LimitPrice) - 0.01), 2);
      this.debug(`Updating limits - Combo 2 ${ticket.orderId}: ${py.fmt(newLimit, ".2f")}`);
      fields.limitPrice = newLimit;
      fields.tag = `Update #${py.str((py.len(ticket.updateRequests) + 1))}`;
      ticket.update(fields);
    }
  }

  comboLegLimitOrders() {
    let close: any;
    let tickets: any;
    let combo1: any;
    let combo2: any;
    let newLimit: any;
    let fields: any;
    if (py.len(this._openLegLimitOrders) === 0) {
      this.log("Submitting ComboLegLimitOrder");
      // submit a limit order to buy 2 shares at .1% below the bar's close
      for (const leg of this._orderLegs) {
        close = py.getItem(this.securities, leg.symbol).close;
        leg.orderPrice = (close * 0.999);
      }
      tickets = this.comboLegLimitOrder(this._orderLegs, 2);
      this._openLegLimitOrders.push(...py.list(tickets));
      // submit another limit order to sell 2 shares at .1% above the bar's close
      for (const leg of this._orderLegs) {
        close = py.getItem(this.securities, leg.symbol).close;
        leg.orderPrice = (close * 1.001);
      }
      tickets = this.comboLegLimitOrder(this._orderLegs, -2);
      this._openLegLimitOrders.push(...py.list(tickets));
    } else {
      combo1 = py.slice(this._openLegLimitOrders, null, py.len(this._orderLegs));
      combo2 = py.slice(this._openLegLimitOrders, -py.len(this._orderLegs));
      // check if either is filled and cancel the other
      if (py.truthy(this.checkGroupOrdersForFills(combo1, combo2))) {
        return;
      }
      // if neither order has filled, bring in the limits by a penny
      for (const ticket of combo1) {
        newLimit = py.round((py.get(ticket, OrderField.LimitPrice) + ((ticket.quantity > 0 ? 1 : -1) * 0.01)), 2);
        this.debug(`Updating limits - Combo #1: ${py.fmt(newLimit, ".2f")}`);
        fields = new UpdateOrderFields();
        fields.limitPrice = newLimit;
        fields.tag = `Update #${py.str((py.len(ticket.updateRequests) + 1))}`;
        ticket.update(fields);
      }
      for (const ticket of combo2) {
        newLimit = py.round((py.get(ticket, OrderField.LimitPrice) + ((ticket.quantity > 0 ? 1 : -1) * 0.01)), 2);
        this.debug(`Updating limits - Combo #2: ${py.fmt(newLimit, ".2f")}`);
        fields.limitPrice = newLimit;
        fields.tag = `Update #${py.str((py.len(ticket.updateRequests) + 1))}`;
        ticket.update(fields);
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    const order = this.transactions.getOrderById(orderEvent.orderId);
    if (orderEvent.quantity === 0) {
      throw Object.assign(new Error("OrderEvent quantity is Not expected to be 0, it should hold the current order Quantity"), { name: "AssertionError" });
    }
    if (!py.eq(orderEvent.quantity, order.quantity)) {
      throw Object.assign(new Error(`OrderEvent quantity should hold the current order Quantity. Got ${orderEvent.quantity}, expected ${order.quantity}`), { name: "AssertionError" });
    }
    if ((order.type === OrderType.ComboLegLimit && orderEvent.limitPrice === 0)) {
      throw Object.assign(new Error("OrderEvent.LIMIT_PRICE is not expected to be 0 for ComboLegLimitOrder"), { name: "AssertionError" });
    }
  }

  checkGroupOrdersForFills(combo1: any, combo2: any) {
    if (py.all(py.gen(combo1, (x: any) => x.status === OrderStatus.Filled))) {
      this.log(`${py.getItem(combo1, 0).orderType}: Canceling combo #2, combo #1 is filled.`);
      if (py.any(py.gen(combo2, (x: any) => OrderExtensions.isOpen(x.status)))) {
        for (const ticket of py.iter(combo2)) {
          ticket.cancel("Combo #1 filled.");
        }
      }
      return true;
    }
    if (py.all(py.gen(combo2, (x: any) => x.status === OrderStatus.Filled))) {
      this.log(`${py.getItem(combo2, 0).orderType}: Canceling combo #1, combo #2 is filled.`);
      if (py.any(py.gen(combo1, (x: any) => OrderExtensions.isOpen(x.status)))) {
        for (const ticket of py.iter(combo1)) {
          ticket.cancel("Combo #2 filled.");
        }
      }
      return true;
    }
    return false;
  }

  onEndOfAlgorithm() {
    const filledOrders = py.list(this.transactions.getOrders((x: any) => x.status === OrderStatus.Filled));
    const orderTickets = py.list(this.transactions.getOrderTickets());
    const openOrders = this.transactions.getOpenOrders();
    const openOrderTickets = py.list(this.transactions.getOpenOrderTickets());
    const remainingOpenOrders = this.transactions.getOpenOrdersRemainingQuantity();
    // 6 market, 6 limit, 6 leg limit.
    // Out of the 6 limit orders, 3 are expected to be canceled.
    const expectedOrdersCount = 18;
    const expectedFillsCount = 15;
    if ((py.len(filledOrders) !== expectedFillsCount || py.len(orderTickets) !== expectedOrdersCount)) {
      throw Object.assign(new Error(`There were expected ${expectedFillsCount} filled orders and ${expectedOrdersCount} order tickets, but there were ${py.len(filledOrders)} filled orders and ${py.len(orderTickets)} order tickets`), { name: "AssertionError" });
    }
    const filledComboMarketOrders = py.list(filledOrders).filter((x: any) => x.type === OrderType.ComboMarket).map((x: any) => x);
    const filledComboLimitOrders = py.list(filledOrders).filter((x: any) => x.type === OrderType.ComboLimit).map((x: any) => x);
    const filledComboLegLimitOrders = py.list(filledOrders).filter((x: any) => x.type === OrderType.ComboLegLimit).map((x: any) => x);
    if ((py.len(filledComboMarketOrders) !== 6 || py.len(filledComboLimitOrders) !== 3 || py.len(filledComboLegLimitOrders) !== 6)) {
      throw Object.assign(new Error(`There were expected 6 filled market orders, 3 filled combo limit orders and 6 filled combo leg limit orders, but there were ${py.len(filledComboMarketOrders)} filled market orders, ${py.len(filledComboLimitOrders)} filled combo limit orders and ${py.len(filledComboLegLimitOrders)} filled combo leg limit orders`), { name: "AssertionError" });
    }
    if ((py.len(openOrders) !== 0 || py.len(openOrderTickets) !== 0)) {
      throw Object.assign(new Error("No open orders or tickets were expected"), { name: "AssertionError" });
    }
    if (remainingOpenOrders !== 0) {
      throw Object.assign(new Error("No remaining quantity to be filled from open orders was expected"), { name: "AssertionError" });
    }
  }
}
