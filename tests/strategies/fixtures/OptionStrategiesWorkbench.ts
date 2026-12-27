// Option strategies as combo orders: OptionStrategies factories, buy/sell of a strategy, the legs and their tickets, the
// position groups and the margin they use, the chain through optionChain(). GOOG, 2015-12-23 .. 2015-12-24.
export class OptionStrategiesWorkbench extends QCAlgorithm {
  private goog!: QCSymbol;
  private option!: Option;
  private stage = 0;
  private straddle: OptionStrategy | null = null;
  private spread: OptionStrategy | null = null;
  private fills: string[] = [];

  initialize(): void {
    this.setStartDate(2015, 12, 23);
    this.setEndDate(2015, 12, 24);
    this.setCash(1_000_000);
    this.goog = this.addEquity('GOOG', Resolution.Minute).symbol;
    this.option = this.addOption('GOOG', Resolution.Minute);
    this.option.setFilter((u: OptionFilterUniverse) => u.includeWeeklys().strikes(-4, 4).expiration(0, 10));
  }

  onData(data: Slice): void {
    if (!data.optionChains.containsKey(this.option.symbol)) return;
    const chain = data.optionChains.get(this.option.symbol);
    if (this.stage === 0) {
      this.stage = 1;
      const underlying = chain.underlying.price;
      const expiry = [...chain].map((c) => c.expiry.getTime()).sort((a, b) => a - b)[0];
      const strikes = [...new Set([...chain].filter((c) => c.expiry.getTime() === expiry).map((c) => c.strike))].sort((a, b) => a - b);
      const atm = strikes.reduce((best, s) => (Math.abs(s - underlying) < Math.abs(best - underlying) ? s : best), strikes[0]);
      const above = strikes.find((s) => s > atm) ?? atm;
      const expiration = new Date(expiry);
      this.straddle = OptionStrategies.straddle(this.option.symbol, atm, expiration);
      this.spread = OptionStrategies.bullCallSpread(this.option.symbol, atm, above, expiration);
      this.debug(`strategies underlying=${underlying} atm=${atm} above=${above} expiry=${expiration.toISOString().slice(0, 10)} straddle=${this.straddle.name} legs=${this.straddle.optionLegs.count} spread=${this.spread.name} legs=${this.spread.optionLegs.count} legRights=${[...this.spread.optionLegs].map((l) => `${OptionRight[l.right]}@${l.strike}x${l.quantity}`).join(',')}`);
      const tickets = this.buy(this.straddle, 2, false, 'long straddle');
      const spreadTickets = this.buy(this.spread, 1, false, 'bull call spread');
      this.debug(`tickets straddle=${tickets.count} ids=${[...tickets].map((t) => t.orderId).join(',')} groupId=${[...new Set([...tickets].map((t) => this.transactions.getOrderById(t.orderId).groupOrderManager?.id ?? 'none'))].join('|')} spread=${spreadTickets.count}`);
    } else if (this.stage === 1 && this.time.getUTCHours() === 12 && this.time.getUTCMinutes() === 0) {
      this.stage = 2;
      const groups = [...this.portfolio.positions.groups];
      this.debug(`groups=${groups.length} descriptions=${groups.map((g) => `${g.count}leg:${g.buyingPowerModel.constructor.name}`).sort().join(' ')} positions=${groups.reduce((n, g) => n + g.count, 0)} marginUsed=${this.portfolio.totalMarginUsed.toFixed(0)} optionHoldings=${[...this.securities].filter((kvp) => kvp.value.type === SecurityType.Option && kvp.value.invested).map((kvp) => `${kvp.key.value.trim()}=${kvp.value.holdings.quantity}`).sort().join(' ')}`);
      // close the straddle with the opposite combo
      const closing = this.sell(this.straddle!, 2, false, 'close straddle');
      this.debug(`closing tickets=${closing.count}`);
      // the chain through the helper: the same contracts the slice carries
      const viaHelper = this.optionChain(this.goog);
      this.debug(`optionChain helper contracts=${[...viaHelper].length} sliceContracts=${chain.contracts.count}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.fills.push(`${orderEvent.symbol.value.trim()}:${orderEvent.fillQuantity}`);
  }

  onEndOfAlgorithm(): void {
    const options = [...this.securities].filter((kvp) => kvp.value.type === SecurityType.Option && kvp.value.invested).map((kvp) => `${kvp.key.value.trim()}=${kvp.value.holdings.quantity}`).sort();
    this.debug(`end fills=${this.fills.length} optionHoldings=${options.join(' ')} groups=${[...this.portfolio.positions.groups].length} orders=${this.transactions.ordersCount} equity=${this.portfolio.totalPortfolioValue.toFixed(0)}`);
  }
}
