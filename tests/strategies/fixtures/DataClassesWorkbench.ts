// LEAN's data classes built and driven from JavaScript: TradeBar, QuoteBar, Bar and Tick in every constructor form, their
// update(), clone(), collapse() and toString(), the static parse of a csv line with the subscription's config, a tick's
// validity and value, and these objects pushed into a consolidator and an indicator as a user does with data of their own.
export class DataClassesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private done = false;
  private lines: string[] = [];
  private failures: string[] = [];
  private consolidated = 0;

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`); }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(slice: Slice): void {
    if (this.done || !slice.bars.containsKey(this.spy)) return;
    this.done = true;
    const t = slice.time;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    // trade bars
    this.attempt('tradeBar', () => { const b = new TradeBar(t, this.spy, 10, 12, 9, 11, 500); return `${b.open}/${b.high}/${b.low}/${b.close}/${b.volume} price=${b.price} value=${b.value} period=${b.period.totalMinutes} end=${b.endTime.toISOString()} ${b.dataType === MarketDataType.TradeBar}`; });
    this.attempt('tradeBarPeriod', () => { const b = new TradeBar(t, this.spy, 10, 12, 9, 11, 500, TimeSpan.fromHours(1)); return `${b.period.totalMinutes} end=${b.endTime.toISOString()}`; });
    this.attempt('tradeBarUpdate', () => { const b = new TradeBar(t, this.spy, 10, 12, 9, 11, 500); b.update(13, 0, 0, 100, 0, 0); b.update(8, 0, 0, 50, 0, 0); return `${b.open}/${b.high}/${b.low}/${b.close}/${b.volume}`; });
    this.attempt('tradeBarClone', () => { const b = new TradeBar(t, this.spy, 10, 12, 9, 11, 500); const c = b.clone() as TradeBar; const ff = b.clone(true) as TradeBar; return `${c.close} ${c !== b} ${c.symbol.equals(b.symbol)} fillForward=${ff.isFillForward}/${c.isFillForward}`; });
    this.attempt('tradeBarString', () => new TradeBar(t, this.spy, 10, 12, 9, 11, 500).toString());
    this.attempt('tradeBarEmpty', () => { const b = new TradeBar(); return `${b.symbol.equals(QCSymbol.Empty)} ${b.close} ${b.period.totalMinutes}`; });
    // quote bars
    this.attempt('quoteBar', () => { const q = new QuoteBar(t, this.spy, new Bar(10, 11, 9, 10.5), 300, new Bar(10.2, 11.2, 9.2, 10.7), 400, TimeSpan.fromMinutes(1)); return `bid=${q.bid.close} ask=${q.ask.close} close=${q.close} price=${q.price} open=${q.open} sizes=${q.lastBidSize}/${q.lastAskSize} ${q.dataType === MarketDataType.QuoteBar}`; });
    this.attempt('quoteBarCollapse', () => { const q = new QuoteBar(t, this.spy, new Bar(10, 11, 9, 10.5), 300, new Bar(10.2, 11.2, 9.2, 10.7), 400, TimeSpan.fromMinutes(1)); const b = q.collapse(); return `${b.constructor.name} ${b.open}/${b.high}/${b.low}/${b.close} volume=${b.volume}`; });
    this.attempt('quoteBarUpdate', () => { const q = new QuoteBar(t, this.spy, null as unknown as Bar, 0, null as unknown as Bar, 0, TimeSpan.fromMinutes(1)); q.updateBid(10, 100); q.updateAsk(10.4, 200); q.updateBid(9.8, 120); return `bid=${q.bid.open}/${q.bid.high}/${q.bid.low}/${q.bid.close} ask=${q.ask.close} close=${r2(q.close)} sizes=${q.lastBidSize}/${q.lastAskSize}`; });
    this.attempt('quoteBarOneSided', () => { const q = new QuoteBar(t, this.spy, null as unknown as Bar, 0, new Bar(10.2, 11.2, 9.2, 10.7), 400, TimeSpan.fromMinutes(1)); return `bid=${q.bid} close=${q.close} open=${q.open}`; });
    // bars and ticks
    this.attempt('bar', () => { const b = new Bar(10, 11, 9, 10.5); b.update(12); b.update(8.5); return `${b.open}/${b.high}/${b.low}/${b.close}`; });
    this.attempt('tickTrade', () => { const k = new Tick(t, this.spy, 10.5, 10.4, 10.6); return `${TickType[k.tickType]} last=${k.lastPrice} value=${k.value} bid=${k.bidPrice} ask=${k.askPrice} valid=${k.isValid()} ${k.dataType === MarketDataType.Tick}`; });
    this.attempt('tickQuote', () => { const k = new Tick(t, this.spy, 10.4, 10.6); return `${TickType[k.tickType]} bid=${k.bidPrice} ask=${k.askPrice} value=${k.value} valid=${k.isValid()}`; });
    this.attempt('tickOpenInterest', () => { const k = new Tick(t, this.spy, 1234); return `${TickType[k.tickType]} value=${k.value} valid=${k.isValid()}`; });
    this.attempt('tickFields', () => { const k = new Tick(); k.symbol = this.spy; k.time = t; k.tickType = TickType.Trade; k.value = 101; k.quantity = 7; k.exchange = 'P'; k.saleCondition = '12'; k.suspicious = true; k.setValue(); return `${k.lastPrice} q=${k.quantity} ex=${k.exchange} cond=${k.saleCondition} susp=${k.suspicious} valid=${k.isValid()} end=${k.endTime.toISOString()} ${k.toString()}`; });
    this.attempt('tickCopy', () => { const k = new Tick(t, this.spy, 10.5, 10.4, 10.6); const c = new Tick(k); return `${c.lastPrice} ${c.bidPrice} ${c.askPrice} ${c !== k}`; });
    this.attempt('tickUpdate', () => { const k = new Tick(t, this.spy, 10.5, 10.4, 10.6); k.update(11, 10.9, 11.1, 5, 50, 60); return `${k.lastPrice} ${k.bidPrice}/${k.askPrice} q=${k.quantity} sizes=${k.bidSize}/${k.askSize}`; });
    // the static parse of LEAN's csv line, with the subscription's own config
    this.attempt('parse', () => { const config = [...this.subscriptionManager.subscriptions].find((c) => c.symbol.equals(this.spy) && c.tickType === TickType.Trade)!; const b = TradeBar.parse(config, '34200000,1447644,1448422,1447471,1447731,944284', new Date(Date.UTC(2013, 9, 7))); return `${b.time.toISOString()} ${b.open}/${b.high}/${b.low}/${b.close}/${b.volume} ${b.symbol.value}`; });
    this.attempt('parseEquity', () => { const config = [...this.subscriptionManager.subscriptions].find((c) => c.symbol.equals(this.spy) && c.tickType === TickType.Trade)!; const b = TradeBar.parseEquity(config, '34260000,1447700,1448000,1447500,1447900,1000', new Date(Date.UTC(2013, 9, 7))); return `${b.time.toISOString()} ${b.close}`; });
    // consumed by a consolidator and an indicator like any data
    this.attempt('consolidator', () => {
      const c = new TradeBarConsolidator(TimeSpan.fromMinutes(5));
      c.dataConsolidated.add((s: object, bar: TradeBar) => { this.consolidated++; });
      for (let i = 0; i < 11; i++) c.update(new TradeBar(new Date(t.getTime() + i * 60_000), this.spy, 10 + i, 12 + i, 9 + i, 11 + i, 100));
      const working = c.workingBar as TradeBar;
      return `emitted=${this.consolidated} working=${working?.open}/${working?.close} consolidatedClose=${(c.consolidated as TradeBar)?.close}`;
    });
    this.attempt('indicator', () => { const atr = new AverageTrueRange(3); for (let i = 0; i < 5; i++) atr.update(new TradeBar(new Date(t.getTime() + i * 60_000), this.spy, 10, 12 + i, 9, 11, 100)); const sma = new SimpleMovingAverage(2); for (let i = 0; i < 3; i++) sma.update(new Tick(new Date(t.getTime() + i * 1000), this.spy, 10 + i, 10, 10)); return `atr=${atr.isReady}:${r2(atr.current.value)} sma=${sma.isReady}:${sma.current.value}`; });
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`data ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length}`);
  }
}
