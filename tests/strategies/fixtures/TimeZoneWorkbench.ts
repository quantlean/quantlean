// An algorithm in a time zone other than the data's: setTimeZone(Tokyo) against SPY (New York data). What `time`,
// `utcTime` and the bar times read, when the scheduled events fire (algorithm time, an explicit zone, market-relative),
// the exchange hours seen from the algorithm clock, `setStartDate` in the algorithm's zone, and the same with the default.
export class TimeZoneWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private lines: string[] = [];
  private fired: string[] = [];
  private firstBar = true;
  private zone = 'tokyo';
  private hms(d: Date): string { return d.toISOString().slice(5, 16); }

  initialize(): void {
    this.zone = this.getParameter('zone', 'tokyo');
    if (this.zone === 'tokyo') this.setTimeZone(TimeZones.Tokyo);
    else if (this.zone === 'london') this.setTimeZone('Europe/London'); // a string name
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.lines.push(`init time=${this.hms(this.time)} utc=${this.hms(this.utcTime)} zone=${this.timeZone} start=${this.hms(this.startDate)} end=${this.hms(this.endDate)}`);
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(10, 0), () => this.fired.push(`at10 ${this.hms(this.time)}`));
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(10, 0, TimeZones.NewYork), () => this.fired.push(`at10NY ${this.hms(this.time)} utc=${this.hms(this.utcTime)}`));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 1), () => this.fired.push(`open+1 ${this.hms(this.time)} utc=${this.hms(this.utcTime)}`));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.beforeMarketClose(this.spy, 1), () => this.fired.push(`close-1 ${this.hms(this.time)}`));
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.midnight, () => this.fired.push(`midnight ${this.hms(this.time)}`));
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    if (this.firstBar) {
      this.firstBar = false;
      const hours = this.securities.get(this.spy).exchange.hours;
      this.lines.push(`firstBar time=${this.hms(this.time)} utc=${this.hms(this.utcTime)} barTime=${this.hms(bar.time)} barEnd=${this.hms(bar.endTime)} sliceTime=${this.hms(data.time)} sliceUtc=${this.hms(data.utcTime)}`);
      this.lines.push(`exchange open=${this.securities.get(this.spy).exchange.exchangeOpen} isOpenNow=${hours.isOpen(this.securities.get(this.spy).localTime, false)} localTime=${this.hms(this.securities.get(this.spy).localTime)} nextClose=${this.hms(hours.getNextMarketClose(this.securities.get(this.spy).localTime, false))}`);
    }
    if (this.time.getUTCHours() === 0 && this.time.getUTCMinutes() === 0) this.lines.push(`algoMidnightBar time=${this.hms(this.time)} barEnd=${this.hms(bar.endTime)} utc=${this.hms(this.utcTime)}`);
  }

  onEndOfDay(symbol: QCSymbol): void { this.fired.push(`endOfDay ${symbol.value} ${this.hms(this.time)}`); }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`line ${l}`);
    this.debug(`fired ${this.fired.join(' | ')}`);
    this.debug(`end time=${this.hms(this.time)} utc=${this.hms(this.utcTime)}`);
  }
}
