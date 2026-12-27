// Options the way a user trades them: a chain filtered by strikes and expiry, the Greeks and the price model, a combo
// through OptionStrategies, a buy with a limit on the strategy, assignment and expiry through the engine, the underlying.
export class OptionGreeksWorkbench extends QCAlgorithm {
  private option!: QCSymbol;
  private goog!: QCSymbol;
  private checks: string[] = [];
  private traded = false;
  private events: string[] = [];
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 140)}`; } }

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(1_000_000);
    const option = this.addOption('GOOG', Resolution.Minute);
    option.setFilter((u: OptionFilterUniverse) => u.strikes(-3, 3).expiration(0, 10));
    option.priceModel = OptionPriceModels.QuantLib.crankNicolsonFD();
    this.option = option.symbol;
    this.goog = this.option.underlying; // option.underlying (the Security) is set by LEAN after initialize, at the first time step
    this.setSecurityInitializer((s: Security) => { s.setMarketPrice(this.getLastKnownPrice(s)); });
    this.check('canonical', `${this.option.isCanonical()}|${this.option.underlying.value}|${SecurityType[this.option.securityType]}`);
  }

  onData(slice: Slice): void {
    if (this.traded || !slice.optionChains.containsKey(this.option)) return;
    const chain = slice.optionChains.get(this.option);
    const contracts = [...chain].filter((c) => c.right === OptionRight.Call).sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || a.strike - b.strike);
    if (contracts.length < 3) return;
    this.traded = true;
    const expiry = contracts[0].expiry;
    const atExpiry = contracts.filter((c) => c.expiry.getTime() === expiry.getTime());
    this.check('chain', `calls=${contracts.length} expiry=${expiry.toISOString().slice(0, 10)} strikes=${atExpiry.map((c) => c.strike).join('/')} underlying=${chain.underlying.price}`);
    const c = atExpiry[Math.floor(atExpiry.length / 2)];
    this.check('greeks', this.attempt(() => `${c.greeks.delta.toFixed(2)}|iv=${c.impliedVolatility.toFixed(2)}|theo=${c.theoreticalPrice.toFixed(2)}|bid=${c.bidPrice}|ask=${c.askPrice}`));
    this.check('contractProps', `${c.symbol.id.strikePrice}|${OptionRight[c.symbol.id.optionRight]}|${OptionStyle[c.symbol.id.optionStyle]}|${c.symbol.underlying.equals(this.goog)}|${c.openInterest}`);
    // the Security of a contract through the chain
    this.check('security', this.attempt(() => { const s = this.securities.get(c.symbol) as Option; return `${s.constructor.name}|${s.strikePrice}|${s.right}|${s.contractMultiplier}|${s.underlying.symbol.value}`; }));
    // a combo through OptionStrategies
    const low = atExpiry[0].strike, high = atExpiry[atExpiry.length - 1].strike;
    const spread = OptionStrategies.bullCallSpread(this.option, low, high, expiry);
    this.check('strategy', `${spread.name}|legs=${spread.optionLegs.count}|underlying=${spread.underlying.value}`);
    const tickets = this.buy(spread, 2);
    this.check('comboTickets', `${tickets.count}|${[...tickets].map((t) => `${OrderType[t.orderType]}:${t.quantity}:${OrderStatus[t.status]}`).join(',')}`);
    // a limit on the whole strategy
    const limitTickets = this.attempt(() => `${this.order(spread, 1, true, 'spread', new OrderProperties()).count}`);
    this.check('orderWithAsync', limitTickets);
    this.check('wrongLegOrder', this.attempt(() => `${this.sell(OptionStrategies.bearPutSpread(this.option, low, high, expiry), 1).count}`)); // LEAN wants the higher strike first
    this.check('sellTickets', this.attempt(() => `${this.sell(OptionStrategies.bearPutSpread(this.option, high, low, expiry), 1).count}`));
    // single contracts with option-specific orders: exercising a contract we do not hold is invalid, one we hold (the long leg) fills
    this.check('exerciseNotHeld', this.attempt(() => OrderStatus[this.exerciseOption(c.symbol, 1).status]));
    this.check('exerciseHeld', this.attempt(() => OrderStatus[this.exerciseOption(atExpiry[0].symbol, 1).status]));
    this.check('marketOnClose', this.attempt(() => OrderStatus[this.marketOnCloseOrder(c.symbol, 1).status]));
    this.check('positions', `${[...this.portfolio.values].filter((h) => h.invested).length}`);
  }

  onOrderEvent(e: OrderEvent): void {
    if (e.status === OrderStatus.Filled || e.status === OrderStatus.Invalid) this.events.push(`${OrderStatus[e.status]} ${e.symbol.value} ${e.fillQuantity}@${e.fillPrice}${e.message ? ' ' + e.message.slice(0, 60) : ''}`);
  }

  onAssignmentOrderEvent(e: OrderEvent): void { this.events.push(`assignment ${e.symbol.value}`); }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`events ${this.events.join(' | ')}`);
    const holdings = [...this.portfolio.values].filter((h) => h.invested).map((h) => `${h.symbol.value}:${h.quantity}`).sort();
    this.debug(`end holdings=${holdings.join(',')} orders=${this.transactions.ordersCount} combos=${[...this.transactions.getOrders((o: Order) => o.groupOrderManager != null)].length}`);
  }
}
