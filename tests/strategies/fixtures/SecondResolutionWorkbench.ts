// Second bars: SPY at Resolution.Second for one day next to minute IBM, a 15-second consolidator, an indicator on second
// bars, a 30-second schedule, warm-up by span, how an order fills at this resolution, fill-forward of the minute symbol
// inside a second slice, and the slice count of a day of seconds.
export class SecondResolutionWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private trend!: SimpleMovingAverage; // not `sma`: a field of that name would shadow QCAlgorithm.sma()
  private counts = { slices: 0, spy: 0, spyQuotes: 0, ibm: 0, ibmFillForward: 0, consolidated: 0, scheduled: 0, warmup: 0 };
  private firstAfterWarmup = '';
  private fill = '';
  private spanOfSecondBar = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Second).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.trend = this.sma(this.spy, 60, Resolution.Second);
    this.consolidate(this.spy, TimeSpan.fromSeconds(15), (bar: TradeBar) => { this.counts.consolidated++; });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.every(TimeSpan.fromSeconds(30)), () => { this.counts.scheduled++; });
    this.setWarmUp(TimeSpan.fromMinutes(2));
  }

  onData(data: Slice): void {
    this.counts.slices++;
    if (this.isWarmingUp) { this.counts.warmup++; return; }
    if (!this.firstAfterWarmup) this.firstAfterWarmup = `${this.time.toISOString().slice(11, 19)} smaReady=${this.trend.isReady} samples=${this.trend.samples}`;
    if (data.bars.containsKey(this.spy)) {
      this.counts.spy++;
      const bar = data.bars.get(this.spy);
      if (!this.spanOfSecondBar) this.spanOfSecondBar = `${bar.period.totalSeconds}s ${bar.time.toISOString().slice(11, 19)}-${bar.endTime.toISOString().slice(11, 19)}`;
    }
    if (data.quoteBars.containsKey(this.spy)) this.counts.spyQuotes++;
    if (data.bars.containsKey(this.ibm)) { this.counts.ibm++; if (data.bars.get(this.ibm).isFillForward) this.counts.ibmFillForward++; }
    if (!this.portfolio.invested && this.time.getUTCHours() === 10 && this.time.getUTCMinutes() === 0 && this.time.getUTCSeconds() === 0) {
      this.fill = `ordered ${this.time.toISOString().slice(11, 19)}`;
      const ticket = this.marketOrder(this.spy, 100); // fills inside the call: onOrderEvent appends before this line returns
      this.fill += ` status=${OrderStatus[ticket.status]}`;
    }
  }

  onOrderEvent(e: OrderEvent): void {
    if (e.status === OrderStatus.Filled) this.fill += ` filled ${e.utcTime.toISOString().slice(11, 19)}Z at ${e.fillPrice} spyPrice=${this.securities.get(this.spy).price}`;
  }

  onEndOfAlgorithm(): void {
    this.debug(`first ${this.firstAfterWarmup} secondBar=${this.spanOfSecondBar}`);
    this.debug(`fill ${this.fill}`);
    this.debug(`end ${JSON.stringify(this.counts)} sma=${this.trend.current.value.toFixed(4)}`);
  }
}
