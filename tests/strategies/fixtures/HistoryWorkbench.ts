// Every way of asking for history: periods, span and start/end; one symbol as bars, several as slices; trade, quote and
// tick types; fill-forward and extended hours; daily against minute; the last known prices. SPY and IBM, 2013-10-08 .. 09.
export class HistoryWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private done = false;

  initialize(): void {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;

    const periods = this.history(this.spy, 10, Resolution.Minute).toArray();
    const span = this.history(this.spy, TimeSpan.fromMinutes(10), Resolution.Minute).toArray();
    const window = this.history(this.spy, new Date(Date.UTC(2013, 9, 7, 9, 31)), new Date(Date.UTC(2013, 9, 7, 9, 41)), Resolution.Minute).toArray();
    const daily = this.history(this.spy, 3, Resolution.Daily).toArray();
    const dailyDefault = this.history(this.spy, TimeSpan.fromDays(5)).toArray(); // the subscription's resolution: minute
    const slices = this.history([this.spy, this.ibm], 5, Resolution.Minute).toArray();
    const quotes = this.history(QuoteBar, this.spy, 5, Resolution.Minute).toArray();
    const ticks = this.history(Tick, this.spy, new Date(Date.UTC(2013, 9, 7, 9, 31)), new Date(Date.UTC(2013, 9, 7, 9, 31, 30)), Resolution.Tick).toArray(); // a span ending now would be empty: the market is closed at midnight
    const typed = this.history(TradeBar, [this.spy, this.ibm], 3, Resolution.Minute).toArray();
    // extended hours: pre-market minutes before 09:31 are included; without fill forward gaps stay gaps
    const regular = this.history(this.spy, new Date(Date.UTC(2013, 9, 7, 8, 0)), new Date(Date.UTC(2013, 9, 7, 9, 35)), Resolution.Minute).toArray();
    const extended = this.history(this.spy, new Date(Date.UTC(2013, 9, 7, 8, 0)), new Date(Date.UTC(2013, 9, 7, 9, 35)), Resolution.Minute, true, true).toArray();
    const lastKnown = this.getLastKnownPrices(this.spy).toArray();
    const lastPrice = this.getLastKnownPrice(this.securities.get(this.spy));
    this.debug(`init periods=${periods.length} first=${periods[0]?.endTime.toISOString()} last=${periods[periods.length - 1]?.endTime.toISOString()} span=${span.length} window=${window.length} windowFirst=${window[0]?.endTime.toISOString()} daily=${daily.length} dailyFirst=${daily[0]?.endTime.toISOString().slice(0, 10)} dailyDefault=${dailyDefault.length} slices=${slices.length} sliceKeys=${slices[0] ? [...slices[0].keys].map((k) => k.value).sort().join('+') : '-'} quotes=${quotes.length} quoteBid=${quotes[0]?.bid?.close} ticks=${ticks.length} tickTypes=${[...new Set(ticks.map((t) => TickType[t.tickType]))].sort().join('+')} typed=${typed.length} typedKeys=${typed[0] ? [...typed[0].keys].length : 0} regular=${regular.length} extended=${extended.length} lastKnown=${lastKnown.length} lastKnownTypes=${[...new Set(lastKnown.map((d) => d.constructor.name))].sort().join('+')} lastPrice=${lastPrice?.constructor.name}:${lastPrice?.value}`);
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    // inside the run: the last bar of history is the previous minute, not the current one
    const recent = this.history(this.spy, 3, Resolution.Minute).toArray();
    const dailyBoth = this.history([this.spy, this.ibm], 2, Resolution.Daily).toArray();
    const count = this.historyProvider.dataPointCount;
    this.debug(`ondata now=${this.time.toISOString()} recentLast=${recent[recent.length - 1]?.endTime.toISOString()} recentFirst=${recent[0]?.endTime.toISOString()} dailyBoth=${dailyBoth.length} dailyKeys=${dailyBoth.map((s) => [...s.bars.keys].map((k) => k.value).sort().join('+')).join('|')} dataPoints>0=${count > 0}`);
  }
}
