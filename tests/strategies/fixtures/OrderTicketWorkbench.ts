// The order objects the way a user inspects them: every field of OrderTicket (the request and response objects, every
// OrderField, the quantities and the flags, every update helper on working stop-limit, limit-if-touched and trailing stop
// orders), every property of the Order (times, value, marketability, submission prices, time in force, the broker ids),
// the OrderEvent (prices, fee currency, in the money, the short form) and the OrderResponse (error codes). SPY, one day.
export class OrderTicketWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;
  private lines: string[] = [];
  private failures: string[] = [];
  private tickets: OrderTicket[] = [];
  private lastEvent: OrderEvent | null = null;

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`); }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(slice: Slice): void {
    if (!slice.bars.containsKey(this.spy)) return;
    this.bars++;
    const price = this.securities.get(this.spy).price;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    if (this.bars === 1) {
      // a market order that fills, and three working orders far from the market
      this.tickets.push(this.marketOrder(this.spy, 10, false, 'market'));
      this.tickets.push(this.stopLimitOrder(this.spy, 10, r2(price * 1.1), r2(price * 1.11), false, 'stop limit'));
      this.tickets.push(this.limitIfTouchedOrder(this.spy, 10, r2(price * 0.9), r2(price * 0.91), false, 'lit'));
      this.tickets.push(this.trailingStopOrder(this.spy, -10, 0.05, true, false, 'trailing'));
      return;
    }
    if (this.bars === 2) {
      const [market, stopLimit, lit, trailing] = this.tickets;
      this.attempt('market', () => `${OrderStatus[market.status]} qty=${market.quantity} filled=${market.quantityFilled} remaining=${market.quantityRemaining} avg=${r2(market.averageFillPrice)} hasOrder=${market.hasOrder} type=${OrderType[market.orderType]} secType=${SecurityType[market.securityType]} tag=${market.tag} time=${iso(market.time)} events=${market.orderEvents.count} updates=${market.updateRequests.count} cancel=${market.cancelRequest === null}`);
      this.attempt('marketFields', () => { try { market.get(OrderField.LimitPrice); return 'no refusal'; } catch (e) { return `refused: ${String((e as Error).message).split('\n')[0].slice(0, 60)}`; } }); // a field the order type has not
      this.attempt('requests', () => { const req = market.submitRequest; const recent = market.getMostRecentOrderRequest(); const response = market.getMostRecentOrderResponse(); return `${OrderRequestType[req.orderRequestType]} ${OrderRequestStatus[req.status]} tag=${req.tag} qty=${req.quantity} recent=${OrderRequestType[recent.orderRequestType]} response=${response.isSuccess}/${response.isError}/${response.isProcessed} code=${OrderResponseErrorCode[response.errorCode]} id=${response.orderId}`; });
      this.attempt('stopLimitFields', () => `${OrderStatus[stopLimit.status]} stop=${r2(stopLimit.get(OrderField.StopPrice))} limit=${r2(stopLimit.get(OrderField.LimitPrice))} remaining=${stopLimit.quantityRemaining}`);
      this.attempt('litFields', () => `${OrderStatus[lit.status]} trigger=${r2(lit.get(OrderField.TriggerPrice))} limit=${r2(lit.get(OrderField.LimitPrice))}`);
      this.attempt('trailingFields', () => `${OrderStatus[trailing.status]} amount=${trailing.get(OrderField.TrailingAmount)} stop=${trailing.get(OrderField.StopPrice) > 0}`);
      // a boolean field: get(field) is LEAN's Get<decimal> and refuses; get(Boolean, field) is Get<bool>
      this.attempt('trailingPercentage', () => { let plain; try { plain = String(trailing.get(OrderField.TrailingAsPercentage)); } catch (e) { plain = `refused: ${String((e as Error).message).split('\n')[0].slice(0, 40)}`; } let typed; try { typed = String(trailing.get(Boolean, OrderField.TrailingAsPercentage)); } catch (e) { typed = `refused: ${String((e as Error).message).split('\n')[0].slice(0, 80)}`; } return `plain=${plain} typed=${typed}`; });
      // every update helper, each answered at once and applied by the handler on the next step
      this.attempt('updates', () => {
        const a = stopLimit.updateStopPrice(r2(price * 1.2), 'stop moved'), b = stopLimit.updateLimitPrice(r2(price * 1.21)), c = stopLimit.updateQuantity(20, 'more');
        const d = lit.updateTriggerPrice(r2(price * 0.8)), e = lit.updateTag('lit retagged'), f = trailing.updateStopTrailingAmount(0.02);
        const fields = new UpdateOrderFields(); fields.limitPrice = r2(price * 1.22); fields.tag = 'fields';
        const g = stopLimit.update(fields);
        return [a, b, c, d, e, f, g].map((x) => `${x.isSuccess}:${OrderResponseErrorCode[x.errorCode]}`).join(' ');
      });
      this.attempt('badUpdate', () => { const x = market.updateQuantity(5); return `${x.isSuccess} ${OrderResponseErrorCode[x.errorCode]} ${x.errorMessage.slice(0, 60)}`; }); // a filled order
      this.attempt('badOrder', () => { const t = this.limitOrder(this.spy, 0, 100); return `${OrderStatus[t.status]} ${OrderResponseErrorCode[t.getMostRecentOrderResponse().errorCode]} ${t.hasOrder}`; });
      // the Order behind the market ticket
      this.attempt('order', () => { const o = this.transactions.getOrderById(market.orderId); return `${OrderType[o.type]} ${OrderStatus[o.status]} ${OrderDirection[o.direction]} qty=${o.quantity} abs=${o.absoluteQuantity} price=${r2(o.price)} value=${r2(o.value)} currency=${o.priceCurrency} marketable=${o.isMarketable} created=${iso(o.createdTime)} lastFill=${o.lastFillTime ? iso(o.lastFillTime) : 'none'} lastUpdate=${o.lastUpdateTime ? iso(o.lastUpdateTime) : 'none'} canceled=${o.canceledTime ? 'yes' : 'none'} tif=${o.timeInForce.constructor.name} tag=${o.tag} brokerIds=${o.brokerId.count} exchange=${(o.properties as OrderProperties).exchange === null ? 'none' : 'set'} getValue=${r2(o.getValue(this.securities.get(this.spy)))} group=${o.groupOrderManager === null}`; });
      this.attempt('submission', () => { const o = this.transactions.getOrderById(market.orderId); const d = o.orderSubmissionData; return `bid=${r2(d.bidPrice)} ask=${r2(d.askPrice)} last=${r2(d.lastPrice)}`; });
      this.attempt('orderClone', () => { const o = this.transactions.getOrderById(stopLimit.orderId); const c = o.clone(); return `${c.constructor.name} ${c !== o} ${c.id === o.id} ${OrderType[c.type]}`; });
      // the fill event of the market order
      this.attempt('event', () => { const e = this.lastEvent!; return `${OrderStatus[e.status]} id=${e.id} order=${e.orderId} ${OrderDirection[e.direction]} fill=${e.fillQuantity}/${e.absoluteFillQuantity}@${r2(e.fillPrice)} ${e.fillPriceCurrency} fee=${e.orderFee.value.amount}${e.orderFee.value.currency} qty=${e.quantity} type=${e.orderType === null ? 'none' : OrderType[e.orderType]} itm=${e.isInTheMoney} assignment=${e.isAssignment} limit=${e.limitPrice}/${e.stopPrice}/${e.triggerPrice} trailing=${e.trailingAmount}/${e.trailingAsPercentage} utc=${iso(e.utcTime)} local=${iso(e.time)} ticket=${e.ticket.orderId === e.orderId} tag=${e.tag} msg=${e.message === ''}`; });
      this.attempt('eventStrings', () => `${this.lastEvent!.shortToString()} | ${this.lastEvent!.toString().slice(0, 40)}`);
      return;
    }
    if (this.bars === 3) {
      const [, stopLimit, lit, trailing] = this.tickets;
      this.attempt('applied', () => `stop=${r2(stopLimit.get(OrderField.StopPrice))}/${r2(stopLimit.get(OrderField.LimitPrice))} qty=${stopLimit.quantity} tag=${stopLimit.tag} status=${OrderStatus[stopLimit.status]} updates=${stopLimit.updateRequests.count} litTrigger=${r2(lit.get(OrderField.TriggerPrice))} litTag=${lit.tag} trailing=${trailing.get(OrderField.TrailingAmount)} lastUpdate=${this.transactions.getOrderById(stopLimit.orderId).lastUpdateTime ? 'set' : 'none'}`);
      this.attempt('cancel', () => { const response = lit.cancel('no longer needed'); return `${response.isSuccess} request=${lit.cancelRequest !== null} tag=${lit.cancelRequest?.tag}`; });
      return;
    }
    if (this.bars === 4) {
      const [, , lit] = this.tickets;
      this.attempt('canceled', () => `${OrderStatus[lit.status]} orderClosed=${lit.orderClosed !== null} canceledTime=${this.transactions.getOrderById(lit.orderId).canceledTime ? 'set' : 'none'} events=${[...lit.orderEvents].map((e) => OrderStatus[e.status]).join(',')} recent=${OrderRequestType[lit.getMostRecentOrderRequest().orderRequestType]}`);
      this.attempt('open', () => `${this.transactions.getOpenOrders().count} tickets=${[...this.transactions.getOrderTickets()].length} byId=${this.transactions.getOrderTicket(this.tickets[1].orderId).orderId}`);
    }
  }

  onOrderEvent(e: OrderEvent): void { if (e.status === OrderStatus.Filled) this.lastEvent = e; }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`ticket ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length} orders=${this.transactions.ordersCount}`);
  }
}
