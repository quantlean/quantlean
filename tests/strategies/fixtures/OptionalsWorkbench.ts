// Optional and positional parameters the way JavaScript spells them: `undefined` in the middle to take a default, `null`
// for a nullable, `params` arrays spread and as arrays, booleans and enums at the tail of long signatures, Date arrays for
// date rules, PortfolioTarget arrays, history with every optional flag, consolidate() with a tick type.
export class OptionalsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private checks: string[] = [];
  private consolidated = { trade: 0, quote: 0, weekly: 0 };
  private fired: string[] = [];
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 120)}`; } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(1_000_000);
    // undefined in the middle takes the default (market, fill forward); the leverage after it is applied
    const spy = this.addEquity('SPY', Resolution.Minute, undefined, undefined, 3);
    this.spy = spy.symbol;
    this.check('undefinedMiddle', `${spy.leverage}|${spy.symbol.id.market}`);
    this.check('nullResolution', this.attempt(() => Resolution[this.addEquity('IBM', null as unknown as Resolution).resolution])); // Resolution? takes null
    this.check('nullNonNullable', this.attempt(() => this.addEquity('BAC', Resolution.Minute, Market.USA, null as unknown as boolean).symbol.value)); // bool does not
    // params: spread and as one array
    this.schedule.on(this.dateRules.on(new Date(Date.UTC(2013, 9, 8)), new Date(Date.UTC(2013, 9, 9))), this.timeRules.at(10, 0), () => this.fired.push(`dates ${this.time.toISOString().slice(0, 10)}`));
    this.check('onDatesArray', this.attempt(() => { this.schedule.on(this.dateRules.on(...[new Date(Date.UTC(2013, 9, 7))]), this.timeRules.at(10, 1), () => this.fired.push(`array ${this.time.toISOString().slice(0, 10)}`)); return 'ok'; }));
    this.check('everyParams', this.attempt(() => { this.schedule.on(this.dateRules.every(DayOfWeek.Tuesday, DayOfWeek.Wednesday), this.timeRules.at(10, 2), () => this.fired.push(`every ${this.time.toISOString().slice(0, 10)}`)); return 'ok'; }));
    this.check('everyArray', this.attempt(() => { this.schedule.on(this.dateRules.every([DayOfWeek.Monday]), this.timeRules.at(10, 3), () => this.fired.push(`everyArray ${this.time.toISOString().slice(0, 10)}`)); return 'ok'; }));
    // history with every flag
    this.check('historyFlags', this.attempt(() => this.history(this.spy, TimeSpan.fromDays(1), Resolution.Minute, false, true).toArray().length));
    this.check('historyFlagsArray', this.attempt(() => this.history([this.spy], TimeSpan.fromDays(1), Resolution.Minute, false, true, DataMappingMode.LastTradingDay, DataNormalizationMode.Raw, 0).toArray().length));
    this.check('historyUndefinedFlags', this.attempt(() => this.history(this.spy, 10, undefined, undefined, true).toArray().length));
    // consolidate() with a tick type and a calendar
    this.consolidate(this.spy, TimeSpan.fromHours(1), TickType.Quote, (bar: QuoteBar) => { this.consolidated.quote++; });
    this.consolidate(this.spy, TimeSpan.fromHours(1), (bar: TradeBar) => { this.consolidated.trade++; });
    this.consolidate(this.spy, Calendar.Weekly, (bar: TradeBar) => { this.consolidated.weekly++; });
    this.check('consolidateReturns', this.attempt(() => this.consolidate(this.spy, Resolution.Daily, TickType.Trade, (bar: TradeBar) => {}).constructor.name));
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy) || this.time.getUTCDate() !== 8 || this.time.getUTCHours() !== 11 || this.time.getUTCMinutes() !== 0) return;
    const targets = [new PortfolioTarget(this.spy, 0.3), new PortfolioTarget('IBM', 0.2)];
    this.check('targetsArray', this.attempt(() => `${this.setHoldings(targets, true).count}`));
    this.check('percentTarget', this.attempt(() => { const t = PortfolioTarget.percent(this, this.spy, 0.1); return `${t == null ? 'null' : `${t.constructor.name}:${t.quantity}`}`; }));
    // the tag is the fourth argument (after asynchronous): a string in the third place is refused, as the typings say
    this.check('targetsTagged', this.attempt(() => `${this.setHoldings([PortfolioTarget.percent(this, this.spy, 0.1)], false, false, 'retarget').count}`));
    this.check('tagInWrongPlace', this.attempt(() => `${this.setHoldings([new PortfolioTarget(this.spy, 0.12)], false, 'retarget' as unknown as boolean).count}`));
    this.check('tagged', [...this.transactions.getOrders((o: Order) => o.tag === 'retarget')].length);
    this.check('liquidateTagged', this.attempt(() => `${this.liquidate('IBM', false, 'bye').count}`));
    this.check('marketOrderProps', this.attempt(() => OrderStatus[this.marketOrder(this.spy, 10, false, 'tagged', new OrderProperties()).status]));
    this.check('limitUndefinedTag', this.attempt(() => OrderStatus[this.limitOrder(this.spy, 10, 100, undefined, undefined, undefined).status]));
    this.check('invested', [...this.portfolio.values].filter((h) => h.invested).map((h) => h.symbol.value).sort().join(','));
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`fired ${this.fired.join('|')}`);
    this.debug(`end consolidated trade=${this.consolidated.trade} quote=${this.consolidated.quote} weekly=${this.consolidated.weekly} orders=${this.transactions.ordersCount}`);
  }
}
