// The Security the way a user reads it in onData: prices and sizes, the cache (last data, all data of a type, a bar added by
// hand), the dynamic data access, the session (the day's OHLC so far), the exchange (open flags, hours, next and previous
// open and close, trading days), the symbol properties, the subscriptions, the manager's totals, a market price set by hand,
// and the flags (tradable, delisted, extended hours, fill forward). SPY and IBM, one day.
export class SecurityApiWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private bars = 0;
  private lines: string[] = [];
  private failures: string[] = [];

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`); }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute, Market.USA, true, 2, true).symbol; // leverage 2, extended hours
    // the session (the day's OHLCV so far, and a window of past sessions) is built only once its window has a size
    this.securities.get(this.spy).session.size = 2;
  }

  onData(slice: Slice): void {
    if (!slice.bars.containsKey(this.spy)) return;
    this.bars++;
    if (this.bars === 35) { // five bars after the first read of the session: a lazily created session fills from here on
      const sess = (this.securities.get(this.spy) as Equity).session;
      this.lines.push(`sessionLater=pastSessions=${sess.count} open=${Math.round(sess.open * 100) / 100} high=${Math.round(sess.high * 100) / 100} low=${Math.round(sess.low * 100) / 100} close=${Math.round(sess.close * 100) / 100} volume=${sess.volume} end=${sess.endTime.toISOString().slice(0, 16)}`);
      return;
    }
    if (this.bars !== 30) return; // 10:00, half an hour into the session
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const s = this.securities.get(this.spy) as Equity;
    const ibm = this.securities.get(this.ibm) as Equity;
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    this.attempt('prices', () => `price=${r2(s.price)} close=${r2(s.close)} open=${r2(s.open)} high=${r2(s.high)} low=${r2(s.low)} volume=${s.volume} bid=${r2(s.bidPrice)}x${s.bidSize} ask=${r2(s.askPrice)}x${s.askSize} oi=${s.openInterest} hasData=${s.hasData}`);
    this.attempt('flags', () => `tradable=${s.isTradable} delisted=${s.isDelisted} extended=${s.isExtendedMarketHours}/${ibm.isExtendedMarketHours} fillForward=${s.isFillDataForward} leverage=${s.leverage}/${ibm.leverage} resolution=${Resolution[s.resolution]} type=${SecurityType[s.type]} custom=${s.isCustomData()} invested=${s.invested} holdStock=${s.holdStock} normalization=${DataNormalizationMode[s.dataNormalizationMode]}`);
    this.attempt('time', () => `local=${iso(s.localTime)} exchangeLocal=${iso(s.exchange.localTime)} zone=${s.exchange.timeZone.id} quote=${s.quoteCurrency.symbol}`);
    this.attempt('lastData', () => { const d = s.getLastData(); return `${d.constructor.name} ${iso(d.endTime)} ${r2(d.price)}`; });
    this.attempt('cache', () => { const c = s.cache; const trades = [...c.getAll(TradeBar)]; const quotes = [...c.getAll(QuoteBar)]; return `trades=${trades.length} quotes=${quotes.length} last=${r2((c.getData() as BaseData).price)} close=${r2(c.close)} hasData=${c.hasData(TradeBar)}/${c.hasData(QuoteBar)} typed=${r2((c.getData(TradeBar) as TradeBar).close)}`; });
    this.attempt('dynamicData', () => { const all = [...s.data.getAll(TradeBar)] as TradeBar[]; return `${all.length} ${r2(all[0].close)} hasTrade=${s.data.hasData(TradeBar)} typed=${r2((s.data.get(TradeBar) as TradeBar).close)}`; });
    this.attempt('session', () => { const sess = s.session; return `pastSessions=${sess.count} ready=${sess.isReady} open=${r2(sess.open)} high=${r2(sess.high)} low=${r2(sess.low)} close=${r2(sess.close)} volume=${sess.volume} oi=${sess.openInterest} end=${iso(sess.endTime)} symbol=${sess.symbol.value}`; }); // the day's session so far
    this.attempt('exchange', () => { const x = s.exchange; return `open=${x.exchangeOpen} closingSoon=${x.closingSoon} dateIsOpen=${x.dateIsOpen(this.time)}/${x.dateIsOpen(new Date(Date.UTC(2013, 9, 12)))} dateTimeIsOpen=${x.dateTimeIsOpen(this.time)}/${x.dateTimeIsOpen(new Date(Date.UTC(2013, 9, 7, 17)))} duringBar=${x.isOpenDuringBar(this.time, new Date(this.time.getTime() + 60_000), false)} closingIn30=${x.isClosingSoon(30)} daysPerYear=${x.tradingDaysPerYear}`; });
    this.attempt('hours', () => { const h = s.exchange.hours; const t = this.time; return `alwaysOpen=${h.isMarketAlwaysOpen} open=${h.isOpen(t, false)} regular=${h.regularMarketDuration.totalHours} nextClose=${iso(h.getNextMarketClose(t, false))} nextOpen=${iso(h.getNextMarketOpen(t, false))} prevOpen=${iso(h.getPreviousMarketOpen(t, false))} nextDay=${h.getNextTradingDay(t).toISOString().slice(0, 10)} prevDay=${h.getPreviousTradingDay(t).toISOString().slice(0, 10)} isDateOpen=${h.isDateOpen(t)} firstOpen=${iso(h.getFirstDailyMarketOpen(t, false))} lastClose=${iso(h.getLastDailyMarketClose(t, false))} holidays=${[...h.holidays].length > 0} zone=${h.timeZone.id}`; });
    this.attempt('marketHours', () => { const mh = s.exchange.hours.getMarketHours(this.time); return `${DayOfWeek[mh.dayOfWeek]} open=${mh.getMarketOpen(TimeSpan.Zero, false)?.totalHours}-${mh.getMarketClose(TimeSpan.Zero, false)?.totalHours} extended=${mh.getMarketOpen(TimeSpan.Zero, true)?.totalHours}-${mh.getMarketClose(TimeSpan.Zero, true)?.totalHours} duration=${mh.marketDuration.totalHours} segments=${mh.segments.count} isOpenNow=${mh.isOpen(TimeSpan.fromHours(10), false)} closedAll=${mh.isClosedAllDay} openAll=${mh.isOpenAllDay}`; });
    this.attempt('symbolProperties', () => { const p = s.symbolProperties; return `${p.description}|${p.quoteCurrency}|${p.contractMultiplier}|${p.minimumPriceVariation}|${p.lotSize}|${p.marketTicker}|${p.priceMagnifier}|${p.strikeMultiplier}|${p.minimumOrderSize}`; });
    this.attempt('subscriptions', () => { const subs = [...s.subscriptions]; return `${subs.length} ${subs.map((c) => `${TickType[c.tickType]}:${c.type.name}:${Resolution[c.resolution]}`).sort().join(',')} config=${s.subscriptionDataConfig.symbol.value} fillForward=${s.subscriptionDataConfig.fillDataForward}`; });
    this.attempt('manager', () => { const m = this.securities; return `count=${m.count} total=${m.total.count} keys=${[...m.keys].map((k) => k.value).sort().join(',')} contains=${m.containsKey(this.spy)}/${m.containsKey(QCSymbol.create('MSFT', SecurityType.Equity, Market.USA))} utc=${iso(m.utcTime)} viaString=${(m.get('IBM') as Equity).symbol.value}`; });
    this.attempt('setMarketPrice', () => { const before = s.price; s.setMarketPrice(new TradeBar(this.time, this.spy, 100, 101, 99, 100.5, 10)); const after = s.price; s.setMarketPrice(s.getLastData()); return `${r2(before)}->${r2(after)}->${r2(s.price)}`; });
    this.attempt('cacheAddData', () => { const bar = new TradeBar(new Date(this.time.getTime() + 60_000), this.spy, 100, 101, 99, 100.5, 10); s.cache.addData(bar); const read = r2(s.cache.close); s.cache.reset(); return `${read} afterReset=${s.cache.hasData(TradeBar)}/${r2(s.cache.close)}`; });
    this.attempt('update', () => { const bar = new TradeBar(this.time, this.spy, 100, 101, 99, 102.5, 10); s.update([bar], TradeBar, false); return `${r2(s.price)} ${r2(s.close)}`; });
    this.attempt('holdings', () => `${s.holdings.symbol.value} qty=${s.holdings.quantity} ${s.holdings.constructor.name}`);
    this.attempt('string', () => s.toString());
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`security ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length}`);
  }
}
