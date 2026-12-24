// getParameter reads the "parameters" map of config.json; `quantlean backtest --parameter NAME VALUE` overrides single entries.
// Parameters are strings in LEAN: parse them (or use the typed overloads with a default value).
export class ParameterizedSma extends QCAlgorithm {
  private spy!: QCSymbol;
  private trend!: SimpleMovingAverage;
  private exitBelow = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    const period = this.getParameter('period', 30);        // number overload: default when the parameter is missing
    const exitPct = this.getParameter('exit-pct', 0.2);
    const label = this.getParameter('label') ?? 'unnamed';  // string (or null when missing)
    this.exitBelow = 1 - exitPct / 100;
    this.trend = this.sma(this.spy, period, Resolution.Minute);
    this.debug(`parameters: period=${period} exit-pct=${exitPct} label=${label}`);
  }

  onData(data: Slice): void {
    if (!this.trend.isReady) return;
    const price = data.bars.get(this.spy)?.close;
    if (price === undefined) return;
    if (!this.portfolio.invested && price > this.trend.current.value) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && price < this.trend.current.value * this.exitBelow) this.liquidate(this.spy);
  }
}
