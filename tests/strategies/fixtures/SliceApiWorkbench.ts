// The Slice the way a user reads it in onData: get by symbol (with and without a default), get by data type (the whole
// dictionary and one symbol), the typed collections and their keys/values/count, iteration over the slice (symbol, data
// pairs) and over a dictionary, tryGetValue, containsKey with a symbol and with a ticker string, allData, hasData,
// time and utcTime, and mergeSlice with a slice built in JavaScript around a TradeBar built in JavaScript. SPY and IBM, one day.
export class SliceApiWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private msft!: QCSymbol;
  private done = false;
  private failures: string[] = [];
  private lines: string[] = [];

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.msft = QCSymbol.create('MSFT', SecurityType.Equity, Market.USA); // never subscribed: a symbol the slice does not carry
  }

  onData(slice: Slice): void {
    if (this.done || !slice.bars.containsKey(this.spy) || !slice.bars.containsKey(this.ibm)) return;
    this.done = true;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    this.attempt('count', () => `${slice.count} hasData=${slice.hasData} keys=${[...slice.keys].map((k) => k.value).sort().join(',')} values=${slice.values.count} allData=${[...slice.allData].length}`);
    this.attempt('time', () => `${slice.time.toISOString()} utc=${slice.utcTime.toISOString()}`);
    this.attempt('getSymbol', () => `${r2((slice.get(this.spy) as TradeBar).close)} ${(slice.get(this.spy) as TradeBar).constructor.name}`);
    this.attempt('getDefault', () => `${slice.get(this.msft, null)} ${slice.get(this.spy, null) !== null}`);
    this.attempt('getType', () => { const d = slice.get(TradeBar); return `${d.constructor.name} count=${d.count} spy=${r2(d.get(this.spy).close)} keys=${[...d.keys].map((k) => k.value).sort().join(',')}`; });
    this.attempt('getTypeSymbol', () => `${r2(slice.get(TradeBar, this.ibm).close)}`);
    this.attempt('getQuoteType', () => `${slice.get(QuoteBar).count}`);
    this.attempt('bars', () => { const b = slice.bars; return `${b.count} ${[...b.keys].length} ${b.values.count} ibm=${r2(b.get(this.ibm).close)} default=${b.get(this.msft, null)} contains=${b.containsKey(this.spy)}/${b.containsKey(this.msft)} time=${b.time.toISOString()}`; });
    this.attempt('barsIteration', () => [...slice.bars].map((pair) => { const [symbol, bar] = pair as unknown as [QCSymbol, TradeBar]; return `${symbol.value}:${r2(bar.close)}`; }).sort().join(' ')); // a dictionary iterates (symbol, bar) pairs
    this.attempt('sliceIteration', () => [...slice].map((pair) => { const [symbol, data] = pair as unknown as [QCSymbol, BaseData]; return `${symbol.value}:${data.constructor.name}`; }).sort().join(' '));
    this.attempt('tryGetValue', () => { const [ok, value] = slice.tryGetValue(this.spy, null) as unknown as [boolean, TradeBar | null]; const [missing, none] = slice.tryGetValue(this.msft, null) as unknown as [boolean, unknown]; return `${ok} ${value?.constructor.name} ${missing} ${none}`; }); // an out parameter comes back as [found, value]
    this.attempt('containsKeyString', () => `${slice.containsKey('SPY')} ${slice.containsKey('MSFT')} ${slice.bars.containsKey('IBM')}`);
    this.attempt('indexer', () => `${r2((slice as unknown as Record<string, TradeBar>)[this.spy.value]?.close ?? NaN)}`);
    this.attempt('empties', () => `splits=${slice.splits.count} dividends=${slice.dividends.count} delistings=${slice.delistings.count} changes=${slice.symbolChangedEvents.count} ticks=${slice.ticks.count} chains=${slice.optionChains.count}/${slice.futureChains.count} margin=${slice.marginInterestRates.count}`);
    this.attempt('merge', () => {
      // a slice built in JavaScript around a bar built in JavaScript, merged into the engine's slice
      const bar = new TradeBar(slice.time, this.msft, 30, 31, 29, 30.5, 1000);
      const other = new Slice(slice.time, [bar], slice.utcTime);
      const before = slice.count;
      slice.mergeSlice(other);
      return `other=${other.count} before=${before} after=${slice.count} msft=${slice.containsKey(this.msft)} close=${r2((slice.get(this.msft) as TradeBar).close)} inBars=${slice.bars.containsKey(this.msft)} keys=${[...slice.keys].map((k) => k.value).sort().join(',')}`;
    });
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`slice ${l}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} failed=${this.failures.length}`);
  }
}
