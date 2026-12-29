// Combo orders the way a user trades an option spread: a butterfly of three GOOG calls as a combo market order, as a combo limit
// order placed away from the market and then updated into it, as a combo leg limit order with a price per leg updated the same
// way; the tickets, their group order manager, the fills landing together; and a one-updates-other pair (take profit, stop loss)
// on the equity. GOOG, 2015-12-24 (a half day), the day LEAN's own combo regressions use.
export class ComboOrdersWorkbench extends QCAlgorithm {
  private goog!: QCSymbol;
  private option!: Option;
  private legs: Leg[] | null = null;
  private minute = 0;
  private lines: string[] = [];
  private failures: string[] = [];
  private events: string[] = [];
  private market: OrderTicket[] = [];
  private limit: OrderTicket[] = [];
  private legLimit: OrderTicket[] = [];
  private ouo: OrderTicket[] = [];

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 160)}`); }
  }
  private tickets(tickets: Iterable<OrderTicket>): string {
    return [...tickets].map((t) => `${OrderType[t.orderType]}:${t.quantity}:${OrderStatus[t.status]}:g${t.submitRequest.groupOrderManager?.id ?? '-'}`).join(' ');
  }
  private comboPrice(): number { return this.legs!.reduce((sum, leg) => sum + leg.quantity * this.securities.get(leg.symbol).close, 0); }

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(200_000);
    this.goog = this.addEquity('GOOG', Resolution.Minute, Market.USA, true, 4, true).symbol;
    this.option = this.addOption('GOOG', Resolution.Minute);
    this.option.setFilter((u: OptionFilterUniverse) => u.standardsOnly().strikes(-2, 2).expiration(0, 180));
  }

  onData(slice: Slice): void {
    const r = (x: number) => Math.round(x * 100) / 100;
    if (this.legs === null) {
      const chain = slice.optionChains.get(this.option.symbol);
      if (!chain || !this.isMarketOpen(this.option.symbol)) return;
      const calls = [...chain].filter((c) => c.right === OptionRight.Call);
      const firstExpiry = Math.min(...calls.map((c) => c.expiry.getTime()));
      const front = calls.filter((c) => c.expiry.getTime() === firstExpiry).sort((a, b) => a.strike - b.strike);
      if (front.length < 3) return;
      this.legs = [Leg.create(front[0].symbol, 1), Leg.create(front[1].symbol, -2), Leg.create(front[2].symbol, 1)];
      this.attempt('legs', () => `${this.legs!.map((l) => `${l.symbol.id.strikePrice}x${l.quantity}@${this.securities.get(l.symbol).close}`).join(' ')} combo=${r(this.comboPrice())} expiry=${front[0].expiry.toISOString().slice(0, 10)} time=${this.time.toISOString().slice(11, 16)}`);
      // a combo market order: three tickets, one group, the fills in one moment
      this.attempt('market', () => { this.market = [...this.comboMarketOrder(this.legs!, 2)]; const g = this.market[0].submitRequest.groupOrderManager!; return `${this.tickets(this.market)} group=q${g.quantity}/n${g.count}/dir${OrderDirection[g.direction]}/abs${g.absoluteQuantity} orders=${[...g.orderIds].length} sameGroup=${this.market.every((t) => t.submitRequest.groupOrderManager!.id === g.id)}`; });
      return;
    }
    this.minute++;
    if (this.minute === 2) {
      // a combo limit order away from the market (a buy fills when the combo price falls to the limit), then updated into it
      this.attempt('limitPlaced', () => { const price = r(this.comboPrice()); this.limit = [...this.comboLimitOrder(this.legs!, 2, r(price - 5))]; const g = this.limit[0].submitRequest.groupOrderManager!; return `${this.tickets(this.limit)} combo=${price} limit=${g.limitPrice}`; });
    } else if (this.minute === 4) {
      this.attempt('limitUpdated', () => { const price = r(this.comboPrice()); const response = this.limit[0].update(Object.assign(new UpdateOrderFields(), { limitPrice: r(price + 1), quantity: 2 })); return `${OrderResponseErrorCode[response.errorCode]} limit=${this.limit[0].submitRequest.groupOrderManager!.limitPrice} before=${this.tickets(this.limit)}`; });
    } else if (this.minute === 6) {
      this.attempt('limitAfter', () => `${this.tickets(this.limit)} fills=${this.limit.map((t) => t.quantityFilled).join(',')} limit=${this.limit[0].submitRequest.groupOrderManager!.limitPrice} combo=${r(this.comboPrice())}`);
      // a combo leg limit order: a price per leg, away from the market
      this.attempt('legLimitPlaced', () => { const legs = this.legs!.map((l) => Leg.create(l.symbol, l.quantity, r(this.securities.get(l.symbol).close * (l.quantity > 0 ? 0.7 : 1.3)))); this.legLimit = [...this.comboLegLimitOrder(legs, 2)]; return `${this.tickets(this.legLimit)} limits=${this.legLimit.map((t) => t.get(OrderField.LimitPrice)).join(',')}`; });
    } else if (this.minute === 8) {
      this.attempt('legLimitUpdated', () => this.legLimit.map((t) => { const close = this.securities.get(t.symbol).close; const response = t.update(Object.assign(new UpdateOrderFields(), { limitPrice: r(close * (t.quantity > 0 ? 1.1 : 0.9)) })); return `${OrderResponseErrorCode[response.errorCode]}:${t.get(OrderField.LimitPrice)}`; }).join(' '));
    } else if (this.minute === 10) {
      this.attempt('legLimitAfter', () => `${this.tickets(this.legLimit)} fills=${this.legLimit.map((t) => t.quantityFilled).join(',')} underLimit=${this.legLimit.every((t) => t.quantity > 0 ? t.averageFillPrice <= t.get(OrderField.LimitPrice) : t.averageFillPrice >= t.get(OrderField.LimitPrice))}`);
      // one updates other: a take profit and a stop loss on the equity
      this.attempt('ouo', () => { const f = this.orderFactory; this.marketOrder(this.goog, 10); const price = this.securities.get(this.goog).price; this.ouo = [...this.oneUpdatesOtherOrder([f.limitOrder(this.goog, -10, r(price * 1.001), false, 'Take profit'), f.stopMarketOrder(this.goog, -20, r(price * 0.9), false, 'Stop loss')])]; return `${this.tickets(this.ouo)} links=${this.ouo.map((t) => [...t.contingency.links].map((l) => ContingencyType[l.type]).join('+')).join(' ')} waiting=${this.ouo.map((t) => t.contingency.isWaitingForTrigger).join(',')} count=${this.ouo[0].contingency.count}`; });
    } else if (this.minute === 12) {
      this.attempt('ouoAfter', () => `${this.tickets(this.ouo)} stopQuantity=${this.ouo[1].quantity} tags=${this.ouo.map((t) => t.tag).join('|')}`);
    }
  }

  onOrderEvent(e: OrderEvent): void {
    if (e.status === OrderStatus.Filled || e.status === OrderStatus.PartiallyFilled) this.events.push(`${e.orderId}:${OrderStatus[e.status]}:${e.fillQuantity}:${e.utcTime.toISOString().slice(11, 16)}`);
  }

  onEndOfAlgorithm(): void {
    const all = [...this.transactions.getOrderTickets()];
    this.lines.push(`tickets=${all.length} groups=${new Set(all.map((t) => t.submitRequest.groupOrderManager?.id ?? -1)).size} comboTypes=${[...new Set(all.filter((t) => t.submitRequest.groupOrderManager).map((t) => OrderType[t.orderType]))].sort().join(',')}`);
    this.lines.push(`fills=${this.events.join(' ')}`);
    for (const l of this.lines) this.debug(`combo ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length} orders=${this.transactions.ordersCount} invested=${this.portfolio.invested}`);
  }
}
