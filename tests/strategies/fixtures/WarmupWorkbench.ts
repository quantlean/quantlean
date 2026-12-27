// Warm-up: by bar count at a resolution, indicators ready at the start, automatic indicator warm-up, the warm-up
// boundary, history inside the warm-up, orders refused during it. SPY and IBM, 2013-10-08 .. 2013-10-09.
export class WarmupWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private smaSpy!: SimpleMovingAverage;
  private emaIbm!: ExponentialMovingAverage;
  private autoRsi!: RelativeStrengthIndex;
  private warmupBars = 0;
  private bars = 0;
  private firstWarmupTime = '';
  private lastWarmupTime = '';
  private firstBarTime = '';
  private finishedAt = '';
  private readyAtStart = '';
  private orderDuringWarmup = '';

  initialize(): void {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.settings.automaticIndicatorWarmUp = true;
    this.autoRsi = this.rsi(this.spy, 14, MovingAverageType.Wilders, Resolution.Minute); // warmed from history at creation
    this.smaSpy = this.sma(this.spy, 100, Resolution.Minute); // warmed by the warm-up replay
    this.emaIbm = this.ema(this.ibm, 50, Resolution.Minute);
    this.setWarmUp(120, Resolution.Minute);
    this.debug(`init autoRsi.isReady=${this.autoRsi.isReady} samples=${this.autoRsi.samples} smaSpy.isReady=${this.smaSpy.isReady} warmupPeriod=${this.settings.warmupResolution !== null ? Resolution[this.settings.warmupResolution!] : 'none'}`);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp) {
      this.warmupBars++;
      if (!this.firstWarmupTime) {
        this.firstWarmupTime = this.time.toISOString();
        const h = this.history(this.spy, 2, Resolution.Minute).toArray();
        const ticket = this.marketOrder(this.spy, 1);
        this.orderDuringWarmup = `${OrderStatus[ticket.status]} history=${h.length}`;
      }
      this.lastWarmupTime = this.time.toISOString();
      return;
    }
    this.bars++;
    if (!this.firstBarTime) this.firstBarTime = this.time.toISOString();
    if (!this.portfolio.invested && this.smaSpy.isReady) this.setHoldings(this.spy, 0.5);
  }

  onWarmupFinished(): void {
    this.finishedAt = this.time.toISOString();
    this.readyAtStart = `sma=${this.smaSpy.isReady}(${this.smaSpy.samples}) ema=${this.emaIbm.isReady}(${this.emaIbm.samples}) rsi=${this.autoRsi.isReady}(${this.autoRsi.samples})`;
  }

  onEndOfAlgorithm(): void {
    this.debug(`end warmupBars=${this.warmupBars} firstWarmup=${this.firstWarmupTime} lastWarmup=${this.lastWarmupTime} finishedAt=${this.finishedAt} firstBar=${this.firstBarTime} bars=${this.bars} readyAtStart=${this.readyAtStart} orderDuringWarmup=${this.orderDuringWarmup} orders=${this.transactions.ordersCount} invested=${this.portfolio.invested}`);
  }
}
