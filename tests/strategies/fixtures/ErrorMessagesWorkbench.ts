// What a user sees when their code throws: in a scheduled event, inside an indicator's updated handler, in a consolidator
// handler, and in onData; the message must carry the JS error text and the TypeScript location. Which one throws is a
// parameter (`throwIn`): the test runs the fixture once per site and reads the runtime error.
export class ErrorMessagesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private site = '';
  private _sma!: SimpleMovingAverage;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.site = this.getParameter('throwIn', 'none');
    this._sma = this.sma(this.spy, 5, Resolution.Minute);
    if (this.site === 'initialize') this.explode('initialize');
    if (this.site === 'scheduled') this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => this.explode('scheduled event'));
    if (this.site === 'indicator') this._sma.updated.add(() => this.explode('indicator updated handler'));
    if (this.site === 'consolidator') {
      const c = new TradeBarConsolidator(TimeSpan.fromMinutes(5));
      c.dataConsolidated.add(() => this.explode('consolidator handler'));
      this.subscriptionManager.addConsolidator(this.spy, c);
    }
    if (this.site === 'typeError') this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => { const o: any = undefined; o.property.deeper = 1; });
    if (this.site === 'managed') this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => { this.history(this.spy, -5, Resolution.Minute); });
  }

  private explode(where: string): never {
    throw new Error(`boom in ${where}`);
  }

  onData(data: Slice): void {
    if (this.site === 'onData' && this.time.getUTCHours() === 10 && this.time.getUTCMinutes() === 0) this.explode('onData');
    if (this.site === 'nonError' && this.time.getUTCHours() === 10 && this.time.getUTCMinutes() === 0) throw { code: 42, text: 'a thrown object' };
  }

  onEndOfAlgorithm(): void {
    this.debug(`end site=${this.site}`);
  }
}
