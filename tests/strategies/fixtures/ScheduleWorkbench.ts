// Scheduling and time: every date and time rule, named events and their removal, warm-up, training, the algorithm time
// zone against UTC and exchange time. Logs every event with both clocks the test checks.
export class ScheduleWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private readonly fired = new Map<string, string[]>();
  private warmupBars = 0;
  private bars = 0;
  private warmupFinishedAt = '';
  private trained: string[] = [];
  private removedAfter = '';

  private hit(name: string): void {
    const list = this.fired.get(name) ?? [];
    list.push(`${this.time.toISOString()}|${this.utcTime.toISOString()}`);
    this.fired.set(name, list);
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.setTimeZone(TimeZones.Chicago); // the algorithm clock: UTC-5 in October, the exchange (New York) is UTC-4
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.setWarmUp(TimeSpan.fromDays(3)); // Friday 2013-10-04 is in the warm-up window

    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 1), () => this.hit('open+1'));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.beforeMarketClose(this.spy, 30), () => this.hit('close-30'));
    this.schedule.on(this.dateRules.weekStart(this.spy), this.timeRules.at(10, 30), () => this.hit('weekStart 10:30'));
    this.schedule.on(this.dateRules.weekEnd(this.spy), this.timeRules.at(10, 30, TimeZones.NewYork), () => this.hit('weekEnd 10:30 NY'));
    this.schedule.on(this.dateRules.every(DayOfWeek.Monday, DayOfWeek.Wednesday), this.timeRules.at(14, 0), () => this.hit('mon/wed 14:00'));
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.every(TimeSpan.fromMinutes(90)), () => { if (this.securities.get(this.spy).exchange.exchangeOpen) this.hit('every 90m (open)'); });
    this.schedule.on(this.dateRules.on(2013, 10, 9), this.timeRules.at(15, 45), () => this.hit('on 2013-10-09 15:45'));
    this.schedule.on(this.dateRules.monthStart(this.spy), this.timeRules.midnight, () => this.hit('monthStart'));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.noon, () => this.hit('noon'));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.midnight, () => this.hit('midnight'));
    // a named event removed after it fired twice
    const removable = this.schedule.on('removable', this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 5), () => {
      this.hit('removable');
      if ((this.fired.get('removable') ?? []).length === 2) { this.schedule.remove(removable); this.removedAfter = `${removable.name} ${this.time.toISOString()}`; }
    });
    // training: now and on a schedule
    this.train(() => { this.trained.push(`immediate ${this.time.toISOString()}`); });
    this.train(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 10), () => { this.trained.push(`scheduled ${this.time.toISOString()}`); });
  }

  onData(data: Slice): void {
    if (this.isWarmingUp) { this.warmupBars++; return; }
    this.bars++;
    if (!this.portfolio.invested) this.setHoldings(this.spy, 0.5);
  }

  onWarmupFinished(): void {
    this.warmupFinishedAt = `${this.time.toISOString()}|${this.utcTime.toISOString()}`;
  }

  onEndOfDay(symbol: QCSymbol): void {
    this.hit(`eod ${symbol.value}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end warmupBars=${this.warmupBars} bars=${this.bars} warmupFinishedAt=${this.warmupFinishedAt} removedAfter=${this.removedAfter} trained=${this.trained.length} firstTrain=${this.trained[0]} offsetHours=${(this.utcTime.getTime() - this.time.getTime()) / 3600000}`);
    for (const [name, times] of [...this.fired].sort()) this.debug(`fired ${name}: ${times.length} first=${times[0]} last=${times[times.length - 1]}`);
  }
}
