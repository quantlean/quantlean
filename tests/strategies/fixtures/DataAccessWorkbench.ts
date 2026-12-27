// Every way of reading a Slice: bars, quoteBars, ticks, get(type), get(symbol), containsKey and tryGetValue, keys/values,
// hasData and count, allData, splits/dividends/delistings/symbolChangedEvents as empty collections, the time of the slice,
// a tick subscription next to a minute one, fill-forward flags, bar properties (isFillForward, period, endTime). Equities
// only: the sample data has SPY/IBM minute trade and quote bars and IBM ticks on 2013-10-07.
export class DataAccessWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private slices = 0;
  private ticks = 0;
  private fillForward = 0;
  private checks: string[] = [];
  private seen = new Set<string>();

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Tick).symbol;
  }

  onData(data: Slice): void {
    this.slices++;
    if (data.ticks.containsKey(this.ibm)) {
      const ticks = data.ticks.get(this.ibm);
      this.ticks += ticks.count;
      if (!this.seen.has('tick')) {
        this.seen.add('tick');
        const first = ticks.get(0);
        this.checks.push(`first tick slice time=${data.time.toISOString()} count=${ticks.count} type=${TickType[first.tickType]} price=${first.price} quantity=${first.quantity} exchange=${first.exchange} time=${first.time.toISOString()} barsInSlice=${data.bars.count} kinds=${[...new Set([...ticks].map((t) => TickType[t.tickType]))].sort().join(',')}`);
      }
    }
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.seen.has('first') && (minute !== 10 * 60 || this.time.getUTCSeconds() !== 0 || !data.bars.containsKey(this.spy))) {
      for (const bar of data.bars.values) if (bar.isFillForward) this.fillForward++;
      return;
    }
    if (!this.seen.has('first')) {
      this.seen.add('first');
      this.checks.push(`first time=${data.time.toISOString()} utc=${data.utcTime.toISOString()} hasData=${data.hasData} count=${data.count} keys=${[...data.keys].map((k) => k.value).sort().join(',')}`);
      return;
    }
    this.seen.add('tenAm');
    const tradeBars = data.get(TradeBar);
    const quoteBars = data.get(QuoteBar);
    this.checks.push(`get(TradeBar)=${[...tradeBars.keys].map((k) => k.value).sort().join(',')} get(QuoteBar)=${[...quoteBars.keys].map((k) => k.value).sort().join(',')}`);
    this.checks.push(`bars=${[...data.bars.keys].map((k) => k.value).sort().join(',')} quoteBars=${[...data.quoteBars.keys].map((k) => k.value).sort().join(',')} ticks=${data.ticks.count}`);
    const spy = data.get(this.spy) as TradeBar;
    this.checks.push(`get(symbol) type=${spy.constructor.name} dataType=${MarketDataType[spy.dataType]} period=${spy.period.totalMinutes} endTime=${spy.endTime.toISOString()} time=${spy.time.toISOString()} isFillForward=${spy.isFillForward} value=${spy.value === spy.close}`);
    const missing = QCSymbol.create('MSFT', SecurityType.Equity, Market.USA);
    this.checks.push(`containsKey=${data.containsKey(this.spy)}/${data.containsKey(missing)} bars.containsKey=${data.bars.containsKey(missing)} tryGet=${this.tryGet(data, this.spy)}/${this.tryGet(data, missing)}`);
    // get(key) is dict.get: null for a missing key, or the default given as the second argument; LEAN's getValue is TryGetValue and answers null too
    this.checks.push(`missing get=${this.attempt(() => data.get(missing))} missing bars.get=${this.attempt(() => data.bars.get(missing))} default=${this.attempt(() => (data.bars.get as unknown as (s: QCSymbol, d: string) => unknown)(missing, 'none'))} securities=${this.attempt(() => this.securities.get(missing))} getValue=${this.attempt(() => data.bars.getValue(missing))}`);
    this.checks.push(`values=${[...data.values].map((v) => v.constructor.name).sort().join(',')} allData=${data.allData.toArray().length}`);
    this.checks.push(`events splits=${data.splits.count} dividends=${data.dividends.count} delistings=${data.delistings.count} symbolChanged=${data.symbolChangedEvents.count} marginInterest=${data.marginInterestRates.count}`);
    const quote = data.quoteBars.get(this.spy);
    this.checks.push(`quote bid=${quote.bid?.close} ask=${quote.ask?.close} close=${quote.close} spread=${(quote.ask.close - quote.bid.close).toFixed(4)} lastBidSize=${quote.lastBidSize} lastAskSize=${quote.lastAskSize}`);
    // the 10:00 slice is a minute-bar slice; ticks arrive in their own slices (between the bars)
    this.checks.push(`ticks in bar slice=${data.ticks.containsKey(this.ibm)} ticksSoFar=${this.ticks > 0}`);
  }

  private tryGet(data: Slice, symbol: QCSymbol): string {
    const [ok, value] = data.tryGetValue(symbol, null); // the out parameter is a placeholder; the result is [found, value]
    return `${ok}:${value ? (value as TradeBar).constructor.name : 'none'}`;
  }

  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 100)}`; } }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`end slices=${this.slices} ticks=${this.ticks} fillForward=${this.fillForward}`);
  }
}
