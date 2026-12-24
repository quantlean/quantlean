// A few trades over the sample week so the report has returns, drawdown and trade statistics to show.
export class Reported extends QCAlgorithm {
  private spy!: QCSymbol;
  private fast!: ExponentialMovingAverage;
  private slow!: ExponentialMovingAverage;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.fast = this.ema(this.spy, 15, Resolution.Minute);
    this.slow = this.ema(this.spy, 45, Resolution.Minute);
    this.setWarmUp(TimeSpan.fromDays(1));
  }

  onData(data: Slice): void {
    if (this.isWarmingUp || !this.slow.isReady) return;
    if (!this.portfolio.invested && this.fast.current.value > this.slow.current.value) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && this.fast.current.value < this.slow.current.value) this.liquidate(this.spy);
  }
}
