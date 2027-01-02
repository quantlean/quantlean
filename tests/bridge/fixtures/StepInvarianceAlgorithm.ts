// The step based runtime parks the engine between steps (a null time slice every `backtest-step-slices` slices, at every new
// day and past a handle budget, NodeBacktestSynchronizer). Parking must change nothing: this strategy exercises the engine
// features that live between slices (scheduled events at fixed times and on an interval, a consolidator, an indicator warming
// up, end-of-day, orders placed on a schedule) and logs what it saw; the test runs it with the parking after every slice, after
// every seventh slice and with the default, and every result must be the same.
export class StepInvarianceAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private average!: SimpleMovingAverage;
  private consolidated = 0;
  private scheduledAt: string[] = [];
  private every = 0;
  private endOfDays = 0;
  private slices = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.average = this.sma(this.spy, 30, Resolution.Minute);
    this.consolidate(this.spy, TimeSpan.fromMinutes(15), (bar: TradeBar) => { this.consolidated++; });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => {
      this.scheduledAt.push(this.time.toISOString());
      if (!this.portfolio.get(this.spy).invested) this.setHoldings(this.spy, 0.5);
      else this.liquidate(this.spy);
    });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.every(TimeSpan.fromMinutes(30)), () => { this.every++; });
  }

  onData(data: Slice): void {
    this.slices++;
    if (this.slices === 45 && this.average.isReady) this.debug(`sma@45=${this.average.current.value}`);
  }

  onEndOfDay(symbol: QCSymbol): void {
    this.endOfDays++;
  }

  onEndOfAlgorithm(): void {
    this.debug(`slices=${this.slices} consolidated=${this.consolidated} every=${this.every} endOfDays=${this.endOfDays} smaReady=${this.average.isReady} sma=${this.average.current.value}`);
    this.debug(`scheduled=${this.scheduledAt.join(',')}`);
    this.debug(`orders=${this.transactions.ordersCount} value=${this.portfolio.totalPortfolioValue}`);
  }
}
