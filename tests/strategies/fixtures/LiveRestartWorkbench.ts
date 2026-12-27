// A deployment against an account that already has state (a restart of a live strategy): cash, a position in the
// subscribed symbol, a position in a symbol the strategy never added, an open limit order placed outside LEAN. What the
// strategy sees once the warm-up is over, cancelling the foreign order, liquidating the inherited position.
export class LiveRestartWorkbench extends QCAlgorithm {
  private btc!: QCSymbol;
  private notes: string[] = [];
  private acted = false;

  initialize(): void {
    this.setCash(100000); // what the exchange says wins over this
    this.btc = this.addCrypto('BTCUSD', Resolution.Tick, Market.Coinbase).symbol;
    this.setWarmUp(TimeSpan.fromMinutes(1));
    this.notes.push(`init cash=${this.portfolio.cash} invested=${this.portfolio.invested} securities=${[...this.securities.keys].map((k) => k.value).sort().join(',')}`);
  }

  onWarmupFinished(): void {
    const btc = this.portfolio.get(this.btc);
    const eth = [...this.securities.keys].find((k) => k.value === 'ETHUSD');
    const ethHolding = eth ? this.portfolio.get(eth) : null;
    const open = this.transactions.getOpenOrders().toArray();
    this.notes.push(`warmupFinished cash=${this.portfolio.cash} btc=${btc.quantity}@${btc.averagePrice} eth=${ethHolding ? `${ethHolding.quantity}@${ethHolding.averagePrice} price=${this.securities.get(eth!).price}` : 'none'} securities=${[...this.securities.keys].map((k) => k.value).sort().join(',')}`);
    this.notes.push(`openOrders ${open.map((o) => `${o.id}:${OrderType[o.type]}:${o.quantity}@${(o as LimitOrder).limitPrice}:${OrderStatus[o.status]}:${o.tag}:${o.brokerId.toArray().join('/')}`).join(' ')}`);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp || this.acted || !data.ticks.containsKey(this.btc)) return;
    this.acted = true;
    for (const o of this.transactions.getOpenOrders().toArray()) {
      const ticket = this.transactions.cancelOrder(o.id, 'not mine'); // an OrderTicket; the cancel confirms asynchronously
      this.notes.push(`cancel ${o.id} status=${OrderStatus[ticket.status]} cancelRequested=${ticket.cancelRequest != null} brokerId=${o.brokerId.toArray().join('/')}`);
    }
    this.liquidate(this.btc, false, 'inherited position');
  }

  onOrderEvent(e: OrderEvent): void { this.notes.push(`order ${e.orderId} ${OrderStatus[e.status]} ${e.fillQuantity} ${e.ticket.tag}${e.message ? ` (${e.message})` : ''}`); }

  onEndOfAlgorithm(): void {
    for (const n of this.notes) this.debug(n);
    const btc = this.portfolio.get(this.btc);
    this.debug(`end btc=${btc.quantity} invested=${this.portfolio.invested} cash=${this.portfolio.cash.toFixed(2)} orders=${this.transactions.ordersCount} open=${this.transactions.getOpenOrders().count}`);
  }
}
