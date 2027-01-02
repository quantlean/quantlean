// Dates at the boundary: the UTC fields of a JS Date carry the algorithm's wall clock, and the engine host runs on UTC
// (ADR-31), so the local constructors and getters read the same clock whatever the machine's zone: the test runs this
// fixture with TZ=America/New_York set on the process and expects every form to agree. Logs what each form gives.
export class DatesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private lines: string[] = [];
  private sampled = false;

  initialize(): void {
    this.setStartDate(new Date(Date.UTC(2013, 9, 7)));
    this.setEndDate(new Date('2013-10-08'));
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const offset = new Date(Date.UTC(2013, 9, 7, 12)).getTimezoneOffset();
    this.lines.push(`host offsetMinutes=${offset} start=${this.startDate.toISOString()} end=${this.endDate.toISOString()} timeZone=${this.timeZone}`);
    // a local-time constructor: the same midnight as Date.UTC, since the engine host runs on UTC
    const local = new Date(2013, 9, 8);
    this.lines.push(`localCtor iso=${local.toISOString()} asDateRule=${this.dateRules.on(local) ? 'ok' : 'no'}`);
    this.schedule.on(this.dateRules.on(local), this.timeRules.at(10, 30), () => this.lines.push(`scheduled(localCtor) fired at ${this.time.toISOString()}`));
    this.schedule.on(this.dateRules.on(new Date(Date.UTC(2013, 9, 8))), this.timeRules.at(10, 31), () => this.lines.push(`scheduled(utcCtor) fired at ${this.time.toISOString()}`));
    this.schedule.on(this.dateRules.on(2013, 10, 8), this.timeRules.at(new TimeSpan(10, 32, 0)), () => this.lines.push(`scheduled(numbers) fired at ${this.time.toISOString()}`));
    // history by two dates: UTC and local construction ask for the same wall clock
    const utcBars = this.history(this.spy, new Date(Date.UTC(2013, 9, 4, 10, 0)), new Date(Date.UTC(2013, 9, 4, 11, 0)), Resolution.Minute).toArray();
    const localBars = this.history(this.spy, new Date(2013, 9, 4, 10, 0), new Date(2013, 9, 4, 11, 0), Resolution.Minute).toArray();
    this.lines.push(`history utc=${utcBars.length}:${utcBars[0]?.time.toISOString()}..${utcBars[utcBars.length - 1]?.endTime.toISOString()} local=${localBars.length}:${localBars[0]?.time.toISOString()}..${localBars[localBars.length - 1]?.endTime.toISOString()}`);
  }

  onData(data: Slice): void {
    if (this.sampled || !data.bars.containsKey(this.spy)) return;
    const t = this.time;
    if (t.getUTCHours() !== 15 || t.getUTCMinutes() !== 0) return;
    this.sampled = true;
    // the same instant read both ways
    this.lines.push(`time iso=${t.toISOString()} utc=${t.getUTCDay()}/${t.getUTCHours()}:${t.getUTCMinutes()} local=${t.getDay()}/${t.getHours()}:${t.getMinutes()} utcTime=${this.utcTime.toISOString()} bar.endTime=${data.bars.get(this.spy).endTime.toISOString()}`);
    // a Date built from the clock and handed back: round trip
    const copy = new Date(t.getTime());
    this.lines.push(`roundTrip equals=${copy.getTime() === this.time.getTime()} dayOfWeek=${DayOfWeek[this.time.getUTCDay()]} managedDayOfWeek=${DayOfWeek[this.securities.get(this.spy).exchange.hours.getNextMarketOpen(t, false).getUTCDay()]}`);
    // string forms accepted where a DateTime is expected
    this.lines.push(`strings ${this.attempt(() => this.history(this.spy, new Date('2013-10-04T10:00:00Z'), new Date('2013-10-04T10:05:00Z'), Resolution.Minute).toArray().length)} ${this.attempt(() => this.history(this.spy, new Date('2013-10-04 10:00'), new Date('2013-10-04 10:05'), Resolution.Minute).toArray().length)}`);
  }

  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 100)}`; } }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
  }
}
