// A user's order workbench: every order helper, ticket updates and cancels, order queries, liquidation, fees and holdings
// bookkeeping. Logs each order event and the final state the test checks.
export class OrdersWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private day = 0;
  private lastDay = '';
  private tickets: OrderTicket[] = [];
  private events: string[] = [];
  private limitTicket!: OrderTicket;
  private stopTicket!: OrderTicket;
  private trailingTicket!: OrderTicket;
  private litTicket!: OrderTicket;
  private stopLimitTicket!: OrderTicket;
  private updated = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1_000_000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage, AccountType.Margin);
    this.settings.freePortfolioValuePercentage = 0.02;
    this.defaultOrderProperties.timeInForce = TimeInForce.GoodTilCanceled;
    // a market-on-open order can only be submitted while the market is closed (onEndOfDay fires before the close)
    this.schedule.on(this.dateRules.on(2013, 10, 7), this.timeRules.afterMarketClose(this.spy, 10), () => {
      const ticket = this.marketOnOpenOrder(this.ibm, 5, false, 'moo');
      this.tickets.push(ticket);
      this.debug(`moo placed: ticket ${ticket.orderId} ${OrderStatus[ticket.status]}, tickets now ${this.tickets.length}`);
    });
  }

  onData(data: Slice): void {
    const today = this.time.toISOString().slice(0, 10);
    if (today !== this.lastDay) { this.lastDay = today; this.day++; }
    const spy = data.bars.get(this.spy);
    if (!spy) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();

    if (this.day === 1 && minute === 10 * 60) {
      // market orders in several spellings
      this.tickets.push(this.marketOrder(this.spy, 100, false, 'market 100'));
      this.tickets.push(this.marketOrder('IBM', 50));
      this.tickets.push(this.order(this.spy, 20));
      const ticket = this.buy(this.ibm, 10);
      this.debug(`buy ticket ${ticket.orderId} status=${OrderStatus[ticket.status]} type=${OrderType[ticket.orderType]} quantity=${ticket.quantity} filled=${ticket.quantityFilled} avg=${ticket.averageFillPrice}`);
      this.tickets.push(ticket);
      // resting orders far from the market
      this.limitTicket = this.limitOrder(this.spy, 100, Math.round(spy.close * 0.9 * 100) / 100, false, 'limit 90%');
      this.stopTicket = this.stopMarketOrder(this.spy, -50, Math.round(spy.close * 0.9 * 100) / 100, false, 'stop 90%');
      this.stopLimitTicket = this.stopLimitOrder(this.spy, -50, Math.round(spy.close * 0.9 * 100) / 100, Math.round(spy.close * 0.89 * 100) / 100, false, 'stop limit');
      this.trailingTicket = this.trailingStopOrder(this.spy, -50, 0.05, true, false, 'trailing 5%');
      this.litTicket = this.limitIfTouchedOrder(this.spy, 100, Math.round(spy.close * 0.95 * 100) / 100, Math.round(spy.close * 0.96 * 100) / 100, false, 'lit');
      this.tickets.push(this.limitTicket, this.stopTicket, this.stopLimitTicket, this.trailingTicket, this.litTicket);
      this.tickets.push(this.marketOnCloseOrder(this.spy, 10, false, 'moc'));
    }

    if (this.day === 1 && minute === 11 * 60) {
      // update the limit order: new price (still far), new quantity and tag; then check the response
      const fields = new UpdateOrderFields();
      fields.limitPrice = Math.round(spy.close * 0.91 * 100) / 100;
      fields.quantity = 120;
      fields.tag = 'limit updated';
      const response = this.limitTicket.update(fields);
      this.debug(`update response ${response.isSuccess ? 'ok' : response.errorMessage} limit=${this.limitTicket.get(OrderField.LimitPrice)} qty=${this.limitTicket.quantity} updates=${this.limitTicket.updateRequests.count}`);
      this.updated = true;
      // the short helpers
      this.stopTicket.updateStopPrice(Math.round(spy.close * 0.92 * 100) / 100, 'stop moved');
      this.limitTicket.updateTag('limit tagged');
      // cancel the stop-limit order
      const cancel = this.stopLimitTicket.cancel('not needed');
      this.debug(`cancel response ${cancel.isSuccess ? 'ok' : cancel.errorMessage}`);
    }

    if (this.day === 2 && minute === 10 * 60) {
      // percentage helpers
      this.setHoldings(this.spy, 0.3, false, false, 'setHoldings 30%');
      this.tickets.push(this.sell(this.ibm, 5));
      const open = this.transactions.getOpenOrders();
      const openTickets = this.transactions.getOpenOrderTickets().toArray();
      this.debug(`open orders ${open.count} tickets ${openTickets.length} openTicketIds=${openTickets.map((t) => t.orderId).sort((a, b) => a - b).join(',')}`);
      const byId = this.transactions.getOrderById(this.limitTicket.orderId);
      this.debug(`order by id ${byId.id} type=${OrderType[byId.type]} status=${OrderStatus[byId.status]} tag=${byId.tag} price=${(byId as LimitOrder).limitPrice} quantity=${byId.quantity} timeInForce=${byId.timeInForce.constructor.name}`);
      const filled = this.transactions.getOrders((o: Order) => o.status === OrderStatus.Filled).toArray();
      this.debug(`filled orders ${filled.length} value=${filled.reduce((a, o) => a + Math.abs(o.quantity * o.price), 0).toFixed(2)}`);
    }

    if (this.day === 3 && minute === 10 * 60) {
      // cancel everything open through the tickets, then liquidate one symbol and check holdings
      for (const t of this.transactions.getOpenOrderTickets()) t.cancel('day 3 cleanup');
      const sold = this.liquidate(this.ibm, false, 'liquidate ibm');
      this.debug(`liquidate ibm: ${sold.count} ticket(s), ibm quantity after submit=${this.portfolio.get(this.ibm).quantity}`);
    }

    if (this.day === 4 && minute === 10 * 60) {
      const h = this.portfolio.get(this.spy);
      this.debug(`spy holding qty=${h.quantity} avg=${h.averagePrice.toFixed(4)} cost=${h.holdingsCost.toFixed(2)} value=${h.holdingsValue.toFixed(2)} unrealized=${h.unrealizedProfit.toFixed(2)} fees=${h.totalFees.toFixed(2)} invested=${h.invested} isLong=${h.isLong}`);
      this.debug(`portfolio cash=${this.portfolio.cash.toFixed(2)} tpv=${this.portfolio.totalPortfolioValue.toFixed(2)} holdings=${this.portfolio.totalHoldingsValue.toFixed(2)} fees=${this.portfolio.totalFees.toFixed(2)} margin used=${this.portfolio.totalMarginUsed.toFixed(2)} remaining=${this.portfolio.marginRemaining.toFixed(2)} buyingPower=${this.portfolio.getBuyingPower(this.spy, OrderDirection.Buy).toFixed(2)}`);
      this.liquidate();
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    const order = this.transactions.getOrderById(orderEvent.orderId);
    const line = `${orderEvent.orderId} ${OrderType[order.type]} ${OrderStatus[orderEvent.status]} ${orderEvent.fillQuantity}@${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount} ${order.tag}`;
    this.events.push(line);
    if (orderEvent.status === OrderStatus.Filled || orderEvent.status === OrderStatus.Canceled || orderEvent.status === OrderStatus.Invalid) this.log(`event ${line}`);
  }

  onEndOfAlgorithm(): void {
    const statuses = new Map<string, number>();
    for (const t of this.tickets) statuses.set(OrderStatus[t.status], (statuses.get(OrderStatus[t.status]) ?? 0) + 1);
    this.debug(`end orders=${this.transactions.ordersCount} tickets=${this.tickets.length} statuses=${[...statuses].map(([k, v]) => `${k}:${v}`).sort().join(' ')} events=${this.events.length} invested=${this.portfolio.invested} cash=${this.portfolio.cash.toFixed(2)} fees=${this.portfolio.totalFees.toFixed(2)}`);
    this.debug(`limit ticket status=${OrderStatus[this.limitTicket.status]} tag=${this.limitTicket.tag} trailing=${OrderStatus[this.trailingTicket.status]} lit=${OrderStatus[this.litTicket.status]} stopLimit=${OrderStatus[this.stopLimitTicket.status]}`);
  }
}
