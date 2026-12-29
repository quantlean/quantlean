// Time the way a user handles it in an algorithm set to London time while trading New York data: the algorithm clock
// against UTC and the exchange, scheduled events at a London hour and at a New York hour, the time keeper's zones, the Time
// helpers (unix stamps in seconds, milliseconds and nanoseconds, tradeable days in a zone, bar start and end times, the bar
// count of an interval, date parsing, normalization), and the Date kinds that cross the bridge. SPY minute, one day.
export class TimeZonesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private lines: string[] = [];
  private failures: string[] = [];
  private fired: string[] = [];
  private firstBar = true;

  private attempt(label: string, fn: () => unknown): void {
    try { this.lines.push(`${label}=${fn()}`); } catch (e) { this.failures.push(`${label}: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`); }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setTimeZone(TimeZones.London);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    // a London hour, a New York hour through the symbol's zone, and the market open of New York seen from London
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.at(15, 0), () => this.fired.push(`london15 algo=${iso(this.time)} utc=${iso(this.utcTime)}`));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0, TimeZones.NewYork), () => this.fired.push(`newyork10 algo=${iso(this.time)} utc=${iso(this.utcTime)}`));
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 1), () => this.fired.push(`open+1 algo=${iso(this.time)} utc=${iso(this.utcTime)}`));
    this.attempt('init', () => `zone=${this.timeZone.id} time=${iso(this.time)} utc=${iso(this.utcTime)} start=${iso(this.startDate)} end=${iso(this.endDate)}`);
  }

  onData(slice: Slice): void {
    if (!this.firstBar || !slice.bars.containsKey(this.spy)) return;
    this.firstBar = false;
    const iso = (d: Date) => d.toISOString().slice(0, 16);
    const bar = slice.bars.get(this.spy);
    const spy = this.securities.get(this.spy);
    this.attempt('firstBar', () => `algo=${iso(this.time)} utc=${iso(this.utcTime)} sliceTime=${iso(slice.time)} sliceUtc=${iso(slice.utcTime)} barTime=${iso(bar.time)} barEnd=${iso(bar.endTime)} securityLocal=${iso(spy.localTime)} exchangeLocal=${iso(spy.exchange.localTime)}`);
    this.attempt('timeKeeper', () => { const k = this.timeKeeper as TimeKeeper; const tokyo = k.getTimeIn(TimeZones.Tokyo); const ny = k.getLocalTimeKeeper(TimeZones.NewYork); k.addTimeZone(TimeZones.Sydney); return `utc=${iso(k.utcTime)} tokyo=${iso(tokyo)} ny=${iso(ny.localTime)} nyZone=${ny.timeZone.id} sydney=${iso(k.getTimeIn(TimeZones.Sydney))}`; });
    this.attempt('unix', () => { const t = this.utcTime; const s = Time.dateTimeToUnixTimeStamp(t); const ms = Time.dateTimeToUnixTimeStampMilliseconds(t); const ns = Time.dateTimeToUnixTimeStampNanoseconds(t); return `s=${s} ms=${ms} ns=${ns} back=${iso(Time.unixTimeStampToDateTime(s))}/${iso(Time.unixMillisecondTimeStampToDateTime(ms))}/${iso(Time.unixNanosecondTimeStampToDateTime(ns))} jsAgrees=${Math.round(t.getTime() / 1000) === s}`; });
    this.attempt('bars', () => { const start = Time.getStartTimeForTradeBars(spy.exchange.hours, this.time, TimeSpan.fromMinutes(1), 30, false, spy.exchange.timeZone); const end = Time.getEndTimeForTradeBars(spy.exchange.hours, start, TimeSpan.fromMinutes(1), 30, false); const n = Time.getNumberOfTradeBarsInInterval(spy.exchange.hours, new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 12)), TimeSpan.fromHours(1)); return `start30=${iso(start)} end=${iso(end)} hourBarsInWeek=${n}`; });
    this.attempt('days', () => { const ny = [...Time.eachTradeableDayInTimeZone(spy.exchange.hours, new Date(Date.UTC(2013, 9, 4)), new Date(Date.UTC(2013, 9, 9)), TimeZones.London, false)].map(iso); const dates = Time.tradeableDates([spy], new Date(Date.UTC(2013, 9, 4)), new Date(Date.UTC(2013, 9, 9))); return `london=${ny.join(',')} tradeableCount=${dates} saturdayTradable=${Time.tradableDate([spy], new Date(Date.UTC(2013, 9, 5)))} mondayTradable=${Time.tradableDate([spy], new Date(Date.UTC(2013, 9, 7)))}`; });
    this.attempt('helpers', () => `parse=${Time.parseDate('2013-10-07').toISOString().slice(0, 10)}/${Time.parseDate('20131007').toISOString().slice(0, 10)} max=${iso(Time.max(this.time, this.utcTime))} min=${iso(Time.min(this.time, this.utcTime))} abs=${Time.abs(TimeSpan.fromMinutes(-5)).totalMinutes} multiply=${Time.multiply(TimeSpan.fromMinutes(5), 3).totalMinutes} normalize=${Time.normalizeInstantWithinRange(new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 7, 12)), TimeSpan.fromDays(1))} step=${Time.normalizeTimeStep(TimeSpan.fromDays(1), TimeSpan.fromHours(6))} unixStamp=${Time.timeStamp() > 1.7e9} range=${Time.dateTimeRange(new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 10)), TimeSpan.fromDays(1)) ? 'ok' : 'none'} fixStamp=${iso(Time.parseFIXUtcTimestamp('20131007-13:31:00'))}`);
    this.attempt('kinds', () => { const utc = this.utcTime as Date & { [k: symbol]: unknown }; const local = this.time; const fromJs = new Date(Date.UTC(2013, 9, 7, 13, 31)); return `utcKindBack=${iso(Time.unixTimeStampToDateTime(Time.dateTimeToUnixTimeStamp(utc)))} localDiffersFromUtc=${local.getTime() !== utc.getTime()} jsDateToUnix=${Time.dateTimeToUnixTimeStamp(fromJs)} exchangeLocalOfJsDate=${iso(spy.exchange.hours.getNextMarketClose(fromJs, false))}`; });
    this.attempt('dateRules', () => `${[...this.dateRules.everyDay(this.spy).getDates(new Date(Date.UTC(2013, 9, 4)), new Date(Date.UTC(2013, 9, 9)))].map((d) => d.toISOString().slice(0, 10)).join(',')} week=${[...this.dateRules.weekStart(this.spy).getDates(new Date(Date.UTC(2013, 9, 4)), new Date(Date.UTC(2013, 9, 15)))].map((d) => d.toISOString().slice(0, 10)).join(',')}`);
    this.attempt('timeRules', () => `${[...this.timeRules.at(10, 0, TimeZones.NewYork).createUtcEventTimes([new Date(Date.UTC(2013, 9, 7))])].map(iso).join(',')} london=${[...this.timeRules.at(15, 0).createUtcEventTimes([new Date(Date.UTC(2013, 9, 7))])].map(iso).join(',')} open=${[...this.timeRules.afterMarketOpen(this.spy, 1).createUtcEventTimes([new Date(Date.UTC(2013, 9, 7))])].map(iso).join(',')}`);
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`time ${l}`);
    for (const f of this.fired) this.debug(`fired ${f}`);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end lines=${this.lines.length} fired=${this.fired.length} failed=${this.failures.length} endTime=${this.time.toISOString().slice(0, 16)} endUtc=${this.utcTime.toISOString().slice(0, 16)}`);
  }
}
