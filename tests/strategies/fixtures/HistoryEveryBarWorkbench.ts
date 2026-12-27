// The pattern "call history() on every bar": a minute SPY day, each bar asks for the last N minute bars and averages the
// closes, three ways of reading the answer (toArray, for-of, the dataframe-like `close` arrays through indicatorHistory).
// The point is the cost: how many bars a second the bridge serves in a strategy that does this.
export class HistoryEveryBarWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private mode = 'toArray';
  private bars = 100;
  private calls = 0;
  private served = 0;
  private lastMean = 0;
  private startedAt = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.mode = this.getParameter('mode', 'toArray');
    this.bars = this.getParameter('bars', 100);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.startedAt = Date.now();
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    this.calls++;
    if (this.mode === 'toArray') {
      const bars = this.history(this.spy, this.bars, Resolution.Minute).toArray();
      this.served += bars.length;
      this.lastMean = bars.reduce((a, b) => a + b.close, 0) / bars.length;
    } else if (this.mode === 'iterate') {
      let sum = 0, n = 0;
      for (const bar of this.history(this.spy, this.bars, Resolution.Minute)) { sum += bar.close; n++; }
      this.served += n;
      this.lastMean = sum / n;
    } else if (this.mode === 'slices') {
      let sum = 0, n = 0;
      for (const slice of this.history([this.spy], this.bars, Resolution.Minute)) { const bar = slice.bars.get(this.spy); if (bar) { sum += bar.close; n++; } }
      this.served += n;
      this.lastMean = sum / n;
    } else if (this.mode === 'indicator') {
      const points = this.indicatorHistory(new Identity('close'), this.spy, this.bars, Resolution.Minute).current.toArray();
      this.served += points.length;
      this.lastMean = points.reduce((a, p) => a + p.value, 0) / points.length;
    }
  }

  onEndOfAlgorithm(): void {
    const seconds = (Date.now() - this.startedAt) / 1000;
    this.debug(`end mode=${this.mode} calls=${this.calls} served=${this.served} lastMean=${this.lastMean.toFixed(4)} seconds=${seconds.toFixed(1)} barsPerSecond=${Math.round(this.served / seconds)}`);
  }
}
