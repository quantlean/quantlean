// Consolidators of every kind from tick and minute data: tick count, Renko, classic Renko, volume Renko, range, calendar
// (weekly), a chain of two time consolidators, an indicator registered on a consolidator with a field selector, removal.
// SPY ticks and IBM minutes, 2013-10-07 (one day of ticks is 3.4 million data points; no onData, the consolidators run in the engine).
export class ConsolidatorsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private counts = new Map<string, number>();
  private last = new Map<string, string>();
  private fiveMinute!: TradeBarConsolidator;
  private fifteenFromFive!: TradeBarConsolidator;
  private highSma!: SimpleMovingAverage;
  private removable!: TradeBarConsolidator;
  private removedAt = '';

  private hit(name: string, text: string): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    this.last.set(name, text);
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Tick).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;

    // ticks -> bars of 500 ticks
    const tickBars = new TickConsolidator(500);
    tickBars.dataConsolidated.add((_s: any, bar: TradeBar) => this.hit('tick500', `${bar.endTime.toISOString()} o=${bar.open} c=${bar.close} v=${bar.volume}`));
    this.subscriptionManager.addConsolidator(this.spy, tickBars);
    // ticks -> quote bars every 30 minutes
    const quoteBars = new TickQuoteBarConsolidator(TimeSpan.fromMinutes(30));
    quoteBars.dataConsolidated.add((_s: any, bar: QuoteBar) => this.hit('quote30m', `${bar.endTime.toISOString()} bid=${bar.bid?.close} ask=${bar.ask?.close}`));
    this.subscriptionManager.addConsolidator(this.spy, quoteBars);
    // renko on ticks
    const renko = new RenkoConsolidator(0.25);
    renko.dataConsolidated.add((_s: any, bar: RenkoBar) => this.hit('renko', `${bar.endTime.toISOString()} o=${bar.open} c=${bar.close} dir=${bar.direction}`));
    this.subscriptionManager.addConsolidator(this.spy, renko);
    const classic = new ClassicRenkoConsolidator(0.5);
    classic.dataConsolidated.add((_s: any, bar: RenkoBar) => this.hit('classicRenko', `${bar.endTime.toISOString()} o=${bar.open} c=${bar.close}`));
    this.subscriptionManager.addConsolidator(this.spy, classic);
    const volumeRenko = new VolumeRenkoConsolidator(2_000_000);
    volumeRenko.dataConsolidated.add((_s: any, bar: VolumeRenkoBar) => this.hit('volumeRenko', `${bar.endTime.toISOString()} v=${bar.volume}`));
    this.subscriptionManager.addConsolidator(this.spy, volumeRenko);
    const range = new RangeConsolidator(20); // 20 pips (minimum price variation)
    range.dataConsolidated.add((_s: any, bar: RangeBar) => this.hit('range', `${bar.endTime.toISOString()} h=${bar.high} l=${bar.low}`));
    this.subscriptionManager.addConsolidator(this.spy, range);

    // minutes -> 5 minutes -> 15 minutes (a chain), the second fed by hand
    this.fiveMinute = new TradeBarConsolidator(TimeSpan.fromMinutes(5));
    this.fifteenFromFive = new TradeBarConsolidator(TimeSpan.fromMinutes(15));
    this.fiveMinute.dataConsolidated.add((_s: any, bar: TradeBar) => { this.hit('5m', bar.endTime.toISOString()); this.fifteenFromFive.update(bar); });
    this.fifteenFromFive.dataConsolidated.add((_s: any, bar: TradeBar) => this.hit('15m', `${bar.endTime.toISOString()} period=${bar.period.totalMinutes}`));
    this.subscriptionManager.addConsolidator(this.ibm, this.fiveMinute);
    // an indicator on the hourly bars of the chain's input, fed with the bar's high
    const hourly = new TradeBarConsolidator(TimeSpan.fromHours(1));
    this.subscriptionManager.addConsolidator(this.ibm, hourly);
    this.highSma = new SimpleMovingAverage('high sma', 3);
    this.registerIndicator(this.ibm, this.highSma, hourly, (bar: IBaseData) => (bar as TradeBar).high);
    // calendar: a weekly bar (the week is cut by the end date)
    // a C# static field keeps its spelling (Calendar.Weekly)
    this.consolidate(this.ibm, Calendar.Weekly, (bar: TradeBar) => this.hit('weekly', `${bar.time.toISOString().slice(0, 10)}..${bar.endTime.toISOString().slice(0, 10)}`));
    // removed after the first day
    this.removable = new TradeBarConsolidator(TimeSpan.fromMinutes(10));
    this.removable.dataConsolidated.add((_s: any, bar: TradeBar) => this.hit('removable', bar.endTime.toISOString()));
    this.subscriptionManager.addConsolidator(this.ibm, this.removable);
    this.debug(`consolidators for IBM=${this.subscriptionManager.subscriptions.toArray().filter((s) => s.symbol.equals(this.ibm)).reduce((n, s) => n + s.consolidators.count, 0)} for SPY=${this.subscriptionManager.subscriptions.toArray().filter((s) => s.symbol.equals(this.spy)).reduce((n, s) => n + s.consolidators.count, 0)}`);
  }

  onEndOfDay(symbol: QCSymbol): void {
    if (symbol.equals(this.ibm) && !this.removedAt) {
      this.subscriptionManager.removeConsolidator(this.ibm, this.removable);
      this.removedAt = `${this.time.toISOString().slice(0, 10)} after ${this.counts.get('removable') ?? 0}`;
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end highSma=${this.highSma.isReady ? (+this.highSma).toFixed(2) : 'not ready'} samples=${this.highSma.samples} removed=${this.removedAt}`);
    for (const [name, count] of [...this.counts].sort()) this.debug(`count ${name}=${count} last=${this.last.get(name)}`);
  }
}
