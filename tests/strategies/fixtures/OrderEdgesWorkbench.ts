// Orders at the edges: zero and fractional quantities on an equity, a limit price of zero, an order on a ticker that was
// never subscribed, tickers as strings in any case, updating a filled order, cancelling twice, time in force (day, good
// till date), cancelOpenOrders by symbol and tag, the most recent order response. Logs what the test checks.
export class OrderEdgesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private checks: string[] = [];
  private stage = 0;
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 140)}`; } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(1_000_000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.addEquity('IBM', Resolution.Minute);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0 && minute === 10 * 60) {
      this.stage = 1;
      const price = data.bars.get(this.spy).close;
      const zero = this.marketOrder(this.spy, 0);
      this.check('zeroQuantity', `${OrderStatus[zero.status]}:${zero.submitRequest.response.errorCode}`);
      const fractional = this.marketOrder(this.spy, 1.7);
      this.check('fractionalEquity', `${OrderStatus[fractional.status]}:${fractional.quantity}`);
      const zeroPrice = this.limitOrder(this.spy, 10, 0);
      this.check('zeroLimitPrice', `${OrderStatus[zeroPrice.status]}:${zeroPrice.submitRequest.response.errorCode}`);
      this.check('unsubscribedTicker', this.attempt(() => OrderStatus[this.marketOrder('MSFT', 10).status]));
      this.check('unsubscribedSymbol', this.attempt(() => OrderStatus[this.marketOrder(QCSymbol.create('GOOG', SecurityType.Equity, Market.USA), 1).status]));
      this.check('lowercaseTicker', this.attempt(() => `${OrderStatus[this.marketOrder('ibm', 5).status]}:${this.securities.get('ibm').symbol.value}`));
      this.check('stringHoldings', this.attempt(() => `${this.setHoldings('IBM', 0.1).count}`));
      this.check('historyByTicker', this.attempt(() => this.history('SPY', 3, Resolution.Minute).toArray().length));
      // a filled order cannot be updated: the response says so
      const filled = this.marketOrder(this.spy, 10);
      const fields = new UpdateOrderFields();
      fields.quantity = 20;
      const updateFilled = filled.update(fields);
      this.check('updateFilled', `${OrderStatus[filled.status]}:${updateFilled.isError}:${OrderResponseErrorCode[updateFilled.errorCode]}`);
      // cancel twice
      const resting = this.limitOrder(this.spy, 10, Math.round(price * 0.9 * 100) / 100, false, 'resting');
      const first = resting.cancel('first');
      const second = resting.cancel('second');
      this.check('cancelTwice', `${first.isSuccess}:${second.isSuccess}:${OrderResponseErrorCode[second.errorCode]}:${resting.getMostRecentOrderResponse().errorCode}`);
      // time in force: day and good till a date
      const day = new OrderProperties();
      day.timeInForce = TimeInForce.Day;
      const dayOrder = this.limitOrder(this.spy, 10, Math.round(price * 0.9 * 100) / 100, false, 'day order', day);
      const gtd = new OrderProperties();
      gtd.timeInForce = TimeInForce.GoodTilDate(new Date(Date.UTC(2013, 9, 8, 12, 0)));
      const gtdOrder = this.limitOrder(this.spy, 10, Math.round(price * 0.9 * 100) / 100, false, 'gtd order', gtd);
      this.check('timeInForce', `${this.transactions.getOrderById(dayOrder.orderId).timeInForce.constructor.name}:${this.transactions.getOrderById(gtdOrder.orderId).timeInForce.constructor.name}`);
      // cancel every open order of the symbol; the tag argument is the cancel reason written on them, not a filter
      this.limitOrder(this.spy, 10, Math.round(price * 0.8 * 100) / 100, false, 'resting too');
      const openBefore = this.transactions.getOpenOrders(this.spy).count;
      const cancelled = this.transactions.cancelOpenOrders(this.spy, 'cleanup');
      this.check('cancelOpenOrders', `${openBefore}:${cancelled.count}:${[...new Set([...cancelled].map((t) => t.tag))].join('|')}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    const byStatus = new Map<string, number>();
    for (const o of this.transactions.getOrders((_o: Order) => true)) byStatus.set(OrderStatus[o.status], (byStatus.get(OrderStatus[o.status]) ?? 0) + 1);
    this.debug(`end orders=${this.transactions.ordersCount} statuses=${[...byStatus].map(([k, v]) => `${k}:${v}`).sort().join(' ')} open=${this.transactions.getOpenOrders().count}`);
  }
}
