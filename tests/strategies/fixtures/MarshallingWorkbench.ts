// Values at the edges of the bridge: very large and non-finite numbers, bigint, Dates far in the past, null against
// undefined for optional arguments, arrays and Sets where C# wants collections, Symbol identity as a Map key, unicode in
// strings, TimeSpan arithmetic, long and decimal round trips.
export class MarshallingWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private checks: string[] = [];
  private done = false;

  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }

  initialize(): void {
    this.setStartDate(new Date(Date.UTC(2013, 9, 7)));
    this.setEndDate(new Date(Date.UTC(2013, 9, 8)));
    this.setCash(1_000_000_000_000); // a trillion: beyond int32, inside decimal
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.check('cash', this.portfolio.cash);
    this.check('bigintCash', (() => { this.setCash(500_000n as unknown as number); return this.portfolio.cash; })());
    this.setCash(1_000_000);
    this.check('symbolIdentity', this.securities.get(this.spy).symbol === this.spy);
    this.check('mapBySymbol', new Map([[this.spy, 'yes']]).get(this.securities.get(this.spy).symbol));
    this.check('symbolString', `${this.spy}`);
    this.check('symbolEqualsString', this.spy.equals('SPY'));
    this.check('timeSpanHours', TimeSpan.fromDays(1.5).totalHours);
    this.check('timeSpanAdd', TimeSpan.fromHours(1).add(TimeSpan.fromMinutes(30)).totalMinutes);
    this.check('dateMin', this.time.getTime() > new Date(Date.UTC(1, 0, 1)).getTime());
    this.check('startDate', this.startDate.toISOString());
    this.check('unicodeTag', (() => { this.log('ünïcödé 🚀 ∑ 日本'); return 'logged'; })());
    this.check('nullOptional', typeof this.sma(this.spy, 5, null));
    this.check('undefinedOptional', typeof this.sma(this.ibm, 5, undefined));
    this.check('setToIterable', [...this.history(new Set([this.spy, this.ibm]), 2, Resolution.Daily)].length);
    this.check('arrayToParams', [...Insight.group(Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up), Insight.price(this.ibm, TimeSpan.fromDays(1), InsightDirection.Down))].length);
    this.check('groupArray', [...Insight.group(...[Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up)])].length); // a params parameter takes a spread array
    this.check('nanToDecimal', this.attempt(() => this.limitOrder(this.spy, 1, Number.NaN)));
    this.check('infinityToDecimal', this.attempt(() => this.limitOrder(this.spy, 1, Number.POSITIVE_INFINITY)));
    this.check('hugeQuantity', this.attempt(() => OrderStatus[this.marketOrder(this.spy, 1e12).status]));
    this.check('negativeZero', this.attempt(() => String(this.calculateOrderQuantity(this.spy, -0))));
    this.check('decimalRoundTrip', new CashAmount(0.1 + 0.2, 'USD').amount);
    this.check('longVolume', typeof this.history(this.spy, 1, Resolution.Daily).toArray()[0]?.volume);
    this.check('enumByName', Resolution[Resolution.Daily]);
    this.check('nestedArrays', this.attempt(() => `${[...this.history([[this.spy] as unknown as QCSymbol], 1, Resolution.Daily)].length}`));
    // a managed property without a setter: the write lands on the JS object, the engine's value is unchanged
    const insight = Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up, null, 0.25);
    (insight as unknown as { confidence: number }).confidence = 0.9;
    this.check('readonlyWrite', `${insight.confidence}/${Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up, null, 0.25).confidence}`);
  }

  private attempt(fn: () => unknown): string {
    try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 160)}`; }
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    const bar = data.bars.get(this.spy);
    this.check('barVolumeType', typeof bar.volume);
    this.check('barVolume>0', bar.volume > 0);
    this.check('priceDecimals', String(bar.close).replace(/^\d+\.?/, '').length);
    this.check('slicePropertyAccess', data.hasData);
    this.check('sliceKeysCount', [...data.keys].length);
    this.check('kvpIteration', [...data.bars].map((kvp) => `${kvp.key.value}:${typeof kvp.value.close}`).sort().join(','));
    this.check('liquidateArray', this.liquidate([this.spy, this.ibm]).count);
    this.check('tagUnicode', this.marketOrder(this.ibm, 1, false, 'ünïcödé 🚀').tag);
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`end orders=${this.transactions.ordersCount}`);
  }
}
