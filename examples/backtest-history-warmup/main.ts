// history() returns past bars at any time (the data folder is the source); setWarmUp replays data before the start date so
// indicators and rolling windows are populated when trading begins; onWarmupFinished marks the boundary.
export class HistoryAndWarmup extends QCAlgorithm {
  private spy!: QCSymbol;
  private window = new RollingWindow(5);
  private trend!: SimpleMovingAverage;

  initialize(): void {
    this.setStartDate(2013, 10, 9);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.trend = this.sma(this.spy, 30, Resolution.Minute);
    this.setWarmUp(TimeSpan.fromDays(2), Resolution.Minute);

    // an explicit history request at initialization: the last 3 daily bars before the start date
    const daily = [...this.history(this.spy, 3, Resolution.Daily)];
    for (const bar of daily) this.debug(`daily history ${bar.endTime.toISOString().slice(0, 10)} close=${bar.close}`);

    // the same by time span, as slices (several symbols at once)
    const slices = [...this.history([this.spy], TimeSpan.fromHours(2), Resolution.Minute)];
    this.debug(`history slices in the last 2 hours: ${slices.length}`);
  }

  onWarmupFinished(): void {
    this.debug(`warm-up finished at ${this.time.toISOString()}: SMA ready=${this.trend.isReady} window=${this.window.count}`);
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    this.window.add(bar);
    if (this.isWarmingUp || !this.window.isReady) return;
    const oldest = this.window.get(this.window.count - 1) as TradeBar; // [0] is the newest
    if (!this.portfolio.invested && bar.close > oldest.close && bar.close > this.trend.current.value) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && bar.close < oldest.close) this.liquidate(this.spy);
  }
}
