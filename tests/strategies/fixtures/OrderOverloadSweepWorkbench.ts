// Every order helper of QCAlgorithm called through each numeric overload a JS number can reach: an integer quantity, a
// fractional one (rounded by LEAN to the lot size, or refused), a negative one, a ticker string in place of the symbol, the
// asynchronous flag and a tag. The ticket's type, quantity, status and tag are recorded for the test to compare with LEAN's
// rules: market orders fill at the next bar, resting orders far from the market stay submitted and are cancelled at the end.
export class OrderOverloadSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private rows: string[] = [];
  private failed: string[] = [];
  private tickets: OrderTicket[] = [];
  private placed = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(1_000_000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  private place(label: string, fn: () => OrderTicket): void {
    try {
      const t = fn();
      this.tickets.push(t);
      this.rows.push(`${label}: ${OrderType[t.orderType]} qty=${t.quantity} status=${OrderStatus[t.status]} tag=${t.tag}`);
    } catch (e) {
      this.failed.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`);
    }
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar || this.placed || this.time.getUTCHours() !== 10) return;
    this.placed = true;
    const low = Math.round(bar.close * 0.9 * 100) / 100, high = Math.round(bar.close * 1.1 * 100) / 100;
    const quantities: [string, number][] = [['int', 10], ['fraction', 10.6], ['negative', -10]];
    for (const [q, qty] of quantities) {
      this.place(`marketOrder ${q}`, () => this.marketOrder(this.spy, qty, false, `m-${q}`));
      this.place(`order ${q}`, () => this.order(this.spy, qty));
      this.place(`orderTyped ${q}`, () => this.order(this.spy, qty, OrderType.Market));
      this.place(`limitOrder ${q}`, () => this.limitOrder(this.spy, qty, qty > 0 ? low : high, false, `l-${q}`));
      this.place(`stopMarketOrder ${q}`, () => this.stopMarketOrder(this.spy, qty, qty > 0 ? high : low, false, `s-${q}`));
      this.place(`stopLimitOrder ${q}`, () => this.stopLimitOrder(this.spy, qty, qty > 0 ? high : low, qty > 0 ? high + 1 : low - 1, false, `sl-${q}`));
      this.place(`limitIfTouchedOrder ${q}`, () => this.limitIfTouchedOrder(this.spy, qty, qty > 0 ? low : high, qty > 0 ? low + 1 : high - 1, false, `lit-${q}`));
      this.place(`trailingStopOrder ${q}`, () => this.trailingStopOrder(this.spy, qty, 0.05, true, false, `ts-${q}`));
      this.place(`trailingStopOrderWithStop ${q}`, () => this.trailingStopOrder(this.spy, qty, qty > 0 ? high : low, 5, false, false, `tss-${q}`));
      this.place(`marketOnCloseOrder ${q}`, () => this.marketOnCloseOrder(this.spy, qty, false, `moc-${q}`));
    }
    this.place('buy', () => this.buy(this.spy, 10));
    this.place('buy fraction', () => this.buy(this.spy, 10.6));
    this.place('sell', () => this.sell(this.spy, 10));
    this.place('marketOrder ticker', () => this.marketOrder('SPY', 10, true, 'ticker'));
    this.place('marketOrder security', () => this.marketOrder(this.securities.get(this.spy), 10, true, 'security'));
    this.place('setHoldings', () => this.setHoldings(this.spy, 0.1, false, false, 'holdings').get(0)); // a list of tickets, one per target
    this.place('order negative fraction', () => this.order(this.spy, -0.4));
    this.place('marketOrder zero', () => this.marketOrder(this.spy, 0));
  }

  onEndOfAlgorithm(): void {
    for (const r of this.rows) this.debug(`row ${r}`);
    for (const f of this.failed) this.debug(`failed ${f}`);
    const states = this.tickets.map((t) => `${t.orderId}:${OrderStatus[t.status]}`).join(' ');
    this.debug(`final ${states}`);
    const counts = new Map<string, number>();
    for (const t of this.tickets) counts.set(OrderStatus[t.status], (counts.get(OrderStatus[t.status]) ?? 0) + 1);
    this.debug(`end tickets=${this.tickets.length} failed=${this.failed.length} holdings=${this.portfolio.get(this.spy).quantity} ${[...counts].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  }
}
