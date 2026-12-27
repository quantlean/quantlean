// Warm-up in a live deployment (the live parity test runs this fixture through the replay data provider as well as
// a backtest): by time span, by bar count and by daily bars (`mode` parameter). Logs when the warm-up ended and how
// many slices came during and after it.
export class LiveWarmupWorkbench extends QCAlgorithm {
  private bars = 0;
  private warm = 0;
  private first = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Minute);
    const mode = this.getParameter('mode', 'span');
    if (mode === 'span') this.setWarmUp(TimeSpan.fromDays(3));
    else if (mode === 'bars') this.setWarmUp(100);
    else if (mode === 'daily') this.setWarmUp(2, Resolution.Daily);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp) { this.warm++; return; }
    if (!this.first) this.first = this.time.toISOString();
    this.bars++;
  }

  onWarmupFinished(): void { this.debug(`warmup finished at ${this.time.toISOString()} warm=${this.warm}`); }

  onEndOfAlgorithm(): void { this.debug(`end warm=${this.warm} bars=${this.bars} first=${this.first}`); }
}
