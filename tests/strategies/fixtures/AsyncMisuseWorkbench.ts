// What happens to code that leaves the engine's step: a setTimeout and a resolved promise scheduled from onData that
// debug, read the clock and place an order outside the step; a fire-and-forget async method; a timer left pending at the
// end. The engine runs one JavaScript job per step and a step ends at least daily, so these run between steps, at the
// earliest on the next day. The test reads where they landed.
export class AsyncMisuseWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private scheduledAt = '';
  private timerRan: string[] = [];
  private promiseRan: string[] = [];
  private asyncRan: string[] = [];
  private timerOrder = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy) || this.scheduledAt) return;
    if (this.time.getUTCHours() !== 10) return;
    this.scheduledAt = this.time.toISOString();
    setTimeout(() => {
      this.timerRan.push(`timer time=${this.time.toISOString()} utc=${this.utcTime.toISOString()} price=${this.securities.get(this.spy).price > 0}`);
      try {
        const ticket = this.marketOrder(this.spy, 10, false, 'from a timer');
        this.timerOrder = `status=${OrderStatus[ticket.status]} id=${ticket.orderId}`;
      } catch (e) { this.timerOrder = `error=${String((e as Error).message).slice(0, 120)}`; }
      this.debug(`debug from a timer at ${this.time.toISOString()}`);
    }, 0);
    Promise.resolve().then(() => { this.promiseRan.push(`promise time=${this.time.toISOString()}`); });
    void this.later();
    setTimeout(() => { this.timerRan.push('late timer'); }, 60_000); // still pending when the run ends
  }

  private async later(): Promise<void> {
    await new Promise((r) => setTimeout(r, 5));
    this.asyncRan.push(`async time=${this.time.toISOString()} log=${this.attempt(() => { this.log('log from an async method'); return 'ok'; })}`);
  }

  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).slice(0, 100)}`; } }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.debug(`order ${orderEvent.orderId} ${OrderStatus[orderEvent.status]} at ${this.time.toISOString()} tag=${this.transactions.getOrderById(orderEvent.orderId).tag}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end scheduledAt=${this.scheduledAt} timer=${this.timerRan.join('|') || 'none'} order=${this.timerOrder || 'none'} promise=${this.promiseRan.join('|') || 'none'} async=${this.asyncRan.join('|') || 'none'} invested=${this.portfolio.invested} orders=${this.transactions.ordersCount}`);
  }
}
