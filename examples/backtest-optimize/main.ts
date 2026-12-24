// The strategy of backtest-parameters with two parameters; `quantlean optimize` runs it over a grid of values in parallel
// engine workers and picks the best run by a statistic (the target).
export class OptimizedSma extends QCAlgorithm {
  private spy!: QCSymbol;
  private trend!: SimpleMovingAverage;
  private exitBelow = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const period = this.getParameter('period', 30);
    const exitPct = this.getParameter('exit-pct', 0.2);
    this.exitBelow = 1 - exitPct / 100;
    this.trend = this.sma(this.spy, period, Resolution.Minute);
  }

  onData(data: Slice): void {
    if (!this.trend.isReady) return;
    const price = data.bars.get(this.spy)?.close;
    if (price === undefined) return;
    if (!this.portfolio.invested && price > this.trend.current.value) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && price < this.trend.current.value * this.exitBelow) this.liquidate(this.spy);
  }
}
