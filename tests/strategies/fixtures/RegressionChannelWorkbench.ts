// LEAN's RegressionChannelAlgorithm in TypeScript: a daily regression channel indicator on a minute subscription, a chart
// with scatter and line series added up front, trades against the channel, plots from onEndOfDay. Two weeks of SPY minute
// data stand in for the six years of the original.
export class RegressionChannelWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private holdings!: SecurityHolding;
  private _rc!: RegressionChannel;
  private plots = { buy: 0, sell: 0, upper: 0 };

  initialize(): void {
    this.setCash(100000);
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    const equity = this.addEquity('SPY', Resolution.Minute);
    this.spy = equity.symbol;
    this.holdings = equity.holdings;
    this._rc = this.rc(this.spy, 3, 0.5, Resolution.Daily);
    this.setWarmUp(5, Resolution.Daily);
    const plot = new Chart('Trade Plot');
    plot.addSeries(new Series('Buy', SeriesType.Scatter, 0));
    plot.addSeries(new Series('Sell', SeriesType.Scatter, 0));
    plot.addSeries(new Series('UpperChannel', SeriesType.Line, 0));
    plot.addSeries(new Series('LowerChannel', SeriesType.Line, 0));
    plot.addSeries(new Series('Regression', SeriesType.Line, 0));
    this.addChart(plot);
  }

  onData(data: Slice): void {
    if (!this._rc.isReady || !data.containsKey(this.spy) || this.isWarmingUp) return;
    const point = data.get(this.spy);
    if (point == null) return;
    const value = point.value;
    if (this.holdings.quantity <= 0 && value < this._rc.lowerChannel.current.value) { this.setHoldings(this.spy, 1); this.plot('Trade Plot', 'Buy', value); this.plots.buy++; }
    if (this.holdings.quantity >= 0 && value > this._rc.upperChannel.current.value) { this.setHoldings(this.spy, -1); this.plot('Trade Plot', 'Sell', value); this.plots.sell++; }
  }

  onEndOfDay(symbol: QCSymbol): void {
    this.plot('Trade Plot', 'UpperChannel', this._rc.upperChannel.current.value);
    this.plot('Trade Plot', 'LowerChannel', this._rc.lowerChannel.current.value);
    this.plot('Trade Plot', 'Regression', this._rc.linearRegression.current.value);
    this.plots.upper++;
  }

  onEndOfAlgorithm(): void {
    const chart = this.getChartUpdates(true).toArray().find((c) => c.name === 'Trade Plot');
    const series = chart ? [...chart.series.values].map((s) => `${s.name}:${SeriesType[(s as Series).seriesType]}`).sort().join(',') : 'none';
    this.debug(`end ready=${this._rc.isReady} upper=${this._rc.upperChannel.current.value.toFixed(2)} lower=${this._rc.lowerChannel.current.value.toFixed(2)} slope=${this._rc.slope.current.value.toFixed(4)} plots=${JSON.stringify(this.plots)} orders=${this.transactions.ordersCount} qty=${this.holdings.quantity} series=${series}`);
  }
}
