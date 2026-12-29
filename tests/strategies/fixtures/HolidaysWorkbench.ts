// The market hours database at work: a week with Thanksgiving (a holiday) and the half day after it (an early close at
// 13:00), on daily SPY data. Scheduled events before the close, the exchange hours queries for those days, end-of-day
// hooks, and the next open and close across the holiday.
export class HolidaysWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private fired: string[] = [];
  private days: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 11, 25);
    this.setEndDate(2013, 12, 3);
    this.spy = this.addEquity('SPY', Resolution.Daily).symbol;
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.beforeMarketClose(this.spy, 10), () => { this.fired.push(`close-10 ${this.time.toISOString().slice(5, 16)}`); });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 0), () => { this.fired.push(`open ${this.time.toISOString().slice(5, 16)}`); });
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.midnight, () => { this.fired.push(`midnight ${this.time.toISOString().slice(5, 10)}`); });
    const hours = this.securities.get(this.spy).exchange.hours;
    const day = (d: number) => new Date(Date.UTC(2013, 10, d));
    const show = (d: Date) => d.toISOString().slice(5, 16);
    this.debug(`isDateOpen 27=${hours.isDateOpen(day(27))} 28=${hours.isDateOpen(day(28))} 29=${hours.isDateOpen(day(29))} 30=${hours.isDateOpen(day(30))}`);
    this.debug(`nextOpen from 27 16:00 → ${show(hours.getNextMarketOpen(new Date(Date.UTC(2013, 10, 27, 16)), false))}; nextClose from 29 09:30 → ${show(hours.getNextMarketClose(new Date(Date.UTC(2013, 10, 29, 9, 30)), false))}; nextClose from 26 09:30 → ${show(hours.getNextMarketClose(new Date(Date.UTC(2013, 10, 26, 9, 30)), false))}`);
    this.debug(`isOpen 29 12:30=${hours.isOpen(new Date(Date.UTC(2013, 10, 29, 12, 30)), false)} 29 13:30=${hours.isOpen(new Date(Date.UTC(2013, 10, 29, 13, 30)), false)} 28 10:00=${hours.isOpen(new Date(Date.UTC(2013, 10, 28, 10)), false)} 29 13:30 extended=${hours.isOpen(new Date(Date.UTC(2013, 10, 29, 13, 30)), true)}`);
    this.debug(`segments 29: ${[...hours.getMarketHours(day(29)).segments].map((s) => `${MarketHoursState[s.state]}:${s.start.toString()}-${s.end.toString()}`).join(' ')}`);
    // collections of dates read as Dates (a HashSet<DateTime>, Time.EachTradeableDay, Time.EachDay) and a dictionary entry destructures
    const holidays = [...hours.holidays];
    const inWindow = (d: Date) => d >= day(25) && d <= new Date(Date.UTC(2013, 11, 3));
    this.debug(`holidays total=${holidays.length} dates=${holidays.every((d) => d instanceof Date)} in window: ${holidays.filter(inWindow).map((d) => d.toISOString().slice(5, 10)).join(',')} earlyCloses: ${[...hours.earlyCloses].filter(([d]) => inWindow(d as Date)).map(([d, t]) => `${(d as Date).toISOString().slice(5, 10)}@${t}`).join(',')}`);
    // more collections of value types: the dates of a date rule, the event times of a time rule, a brokerage model's order types (an enum)
    const ruleDates = [...this.dateRules.everyDay(this.spy).getDates(day(25), new Date(Date.UTC(2013, 11, 3)))];
    const eventTimes = [...this.timeRules.beforeMarketClose(this.spy, 10).createUtcEventTimes([day(27), day(29)])];
    const orderTypes = [...(new InteractiveBrokersBrokerageModel() as unknown as { supportedOrderTypes: Iterable<number> }).supportedOrderTypes].map((t) => OrderType[t]).sort(); // protected in the typings, readable at run time
    this.debug(`rule dates=${ruleDates.map((d) => d.toISOString().slice(5, 10)).join(',')} eventTimes=${eventTimes.map((d) => d.toISOString().slice(5, 16)).join(',')} orderTypes=${orderTypes.join(',')}`);
    const tradeable = [...Time.eachTradeableDay(this.securities.get(this.spy), day(25), new Date(Date.UTC(2013, 11, 3)))];
    this.debug(`tradeable ${tradeable.map((d) => d.toISOString().slice(5, 10)).join(',')} dates=${tradeable.every((d) => d instanceof Date)} eachDay=${[...Time.eachDay(day(27), day(30))].map((d) => d.toISOString().slice(5, 10)).join(',')}`);
  }

  onData(data: Slice): void { if (data.bars.containsKey(this.spy)) this.days.push(this.time.toISOString().slice(5, 16)); }
  onEndOfDay(symbol: QCSymbol): void { this.fired.push(`eod ${this.time.toISOString().slice(5, 16)}`); }

  onEndOfAlgorithm(): void {
    this.debug(`bars ${this.days.join(' ')}`);
    for (const f of this.fired) this.debug(`fired ${f}`);
    this.debug(`end bars=${this.days.length} fired=${this.fired.length}`);
  }
}
