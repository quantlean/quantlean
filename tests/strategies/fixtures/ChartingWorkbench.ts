// Charting: plot() in every form (name/value, chart/series/value, with an indicator, several indicators at once), custom
// charts with typed series (line, bar, scatter, candle), plotIndicator, a chart added twice, series limits, and what the
// result file carries. The test reads the charts from the backtest result.
export class ChartingWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private _sma!: SimpleMovingAverage;
  private _ema!: ExponentialMovingAverage;
  private _rsi!: RelativeStrengthIndex;
  private plots = 0;
  private checks: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this._sma = this.sma(this.spy, 10, Resolution.Minute);
    this._ema = this.ema(this.spy, 10, Resolution.Minute);
    this._rsi = this.rsi(this.spy, 14, MovingAverageType.Wilders, Resolution.Minute);

    const chart = new Chart('Workbench');
    chart.addSeries(new Series('Close', SeriesType.Line, '$'));
    chart.addSeries(new Series('Volume', SeriesType.Bar, ''));
    const marks = new Series('Marks', SeriesType.Scatter, '$');
    marks.scatterMarkerSymbol = ScatterMarkerSymbol.Triangle;
    marks.color = Color.Red;
    chart.addSeries(marks);
    chart.addSeries(new CandlestickSeries('Candles', '$'));
    this.addChart(chart);
    this.checks.push(`addChartTwice=${this.attempt(() => { this.addChart(new Chart('Workbench')); return 'ok'; })}`);
    this.plotIndicator('Indicators', this._sma, this._ema);
    this.plotIndicator('RSI', true, this._rsi);
  }

  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 120)}`; } }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    const minute = this.time.getUTCMinutes();
    if (minute % 30 !== 0) return;
    this.plots++;
    this.plot('Workbench', 'Close', bar.close);
    this.plot('Workbench', 'Volume', bar.volume);
    if (this.time.getUTCHours() === 10) this.plot('Workbench', 'Marks', bar.high);
    this.plot('Workbench', 'Candles', bar); // a bar into a candlestick series
    this.plot('Quick', bar.close); // chart and series of the same name
    this.plot('Several', this._sma, this._ema); // several indicators at once
    this.plot('Named', 'sma', this._sma.current.value);
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`end plots=${this.plots}`);
  }
}
