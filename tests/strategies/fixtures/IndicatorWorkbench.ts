// A user's indicator workbench (fields are prefixed with _ because a class field named like a helper, `sma`, hides the method):
// many indicator helpers, extension methods, warm-up from history, a rolling window of bars,
// indicatorHistory, a registered indicator on a consolidator, charts and runtime statistics. Logs values the test checks
// against an independent computation from history().
export class IndicatorWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private _sma!: SimpleMovingAverage;
  private _ema!: ExponentialMovingAverage;
  private _rsi!: RelativeStrengthIndex;
  private _macd!: MovingAverageConvergenceDivergence;
  private _bb!: BollingerBands;
  private _atr!: AverageTrueRange;
  private _adx!: AverageDirectionalIndex;
  private _sto!: Stochastic;
  private _vwap!: VolumeWeightedAveragePriceIndicator;
  private _obv!: OnBalanceVolume;
  private _psar!: ParabolicStopAndReverse;
  private don!: DonchianChannel;
  private _kch!: KeltnerChannels;
  private _roc!: RateOfChange;
  private _std!: StandardDeviation;
  private _max!: Maximum;
  private _min!: Minimum;
  private _wilr!: WilliamsPercentR;
  private _mom!: Momentum;
  private ichi!: IchimokuKinkoHyo;
  private ratio!: IndicatorBase;
  private smaOfRsi!: IndicatorBase;
  private spread!: IndicatorBase;
  private hourlySma!: SimpleMovingAverage;
  private manualSma = new SimpleMovingAverage('manual', 10);
  private window = new RollingWindow<TradeBar>(5);
  private closes: number[] = [];
  private updates = 0;
  private hourlyBars = 0;
  private smaReadyAt = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;

    this._sma = this.sma(this.spy, 10, Resolution.Minute);
    this._ema = this.ema(this.spy, 20, Resolution.Minute);
    this._rsi = this.rsi(this.spy, 14, MovingAverageType.Wilders, Resolution.Minute);
    this._macd = this.macd(this.spy, 12, 26, 9, MovingAverageType.Exponential, Resolution.Minute);
    this._bb = this.bb(this.spy, 20, 2, MovingAverageType.Simple, Resolution.Minute);
    this._atr = this.atr(this.spy, 14, MovingAverageType.Simple, Resolution.Minute);
    this._adx = this.adx(this.spy, 14, Resolution.Minute);
    this._sto = this.sto(this.spy, 14, 3, 3, Resolution.Minute);
    this._vwap = this.vwap(this.spy, 30, Resolution.Minute);
    this._obv = this.obv(this.spy, Resolution.Minute);
    this._psar = this.psar(this.spy, 0.02, 0.2, 0.02, Resolution.Minute);
    this.don = this.dch(this.spy, 20, 20, Resolution.Minute);
    this._kch = this.kch(this.spy, 20, 1.5, MovingAverageType.Simple, Resolution.Minute);
    this._roc = this.roc(this.spy, 10, Resolution.Minute);
    this._std = this.std(this.spy, 20, Resolution.Minute);
    this._max = this.max(this.spy, 20, Resolution.Minute);
    this._min = this.min(this.spy, 20, Resolution.Minute);
    this._wilr = this.wilr(this.spy, 14, Resolution.Minute);
    this._mom = this.mom(this.spy, 10, Resolution.Minute);
    this.ichi = this.ichimoku(this.spy, 9, 26, 26, 52, 26, 26, Resolution.Minute);

    // composition
    this.ratio = IndicatorExtensions.over(this._ema, this._sma);
    this.smaOfRsi = IndicatorExtensions.of(new SimpleMovingAverage('smaOfRsi', 5), this._rsi);
    this.spread = IndicatorExtensions.minus(this.sma(this.ibm, 10, Resolution.Minute), this._sma);

    // a registered indicator on an hourly consolidator
    const hourly = new TradeBarConsolidator(TimeSpan.fromHours(1));
    hourly.dataConsolidated.add((_s: any, _b: TradeBar) => { this.hourlyBars++; });
    this.subscriptionManager.addConsolidator(this.spy, hourly);
    this.hourlySma = new SimpleMovingAverage('hourly', 3);
    this.registerIndicator(this.spy, this.hourlySma, hourly);

    // warm up from history: the indicators are ready before the first bar
    this.warmUpIndicator(this.spy, this._sma, Resolution.Minute);
    this.warmUpIndicator(this.spy, this._rsi, Resolution.Minute);
    this.debug(`after warmUpIndicator: sma.isReady=${this._sma.isReady} rsi.isReady=${this._rsi.isReady} sma.samples=${this._sma.samples}`);

    // indicatorHistory: the last 30 values of a fresh indicator
    const history = this.indicatorHistory(new SimpleMovingAverage('ih', 10), this.spy, 30, Resolution.Minute);
    const current = history.current;
    this.debug(`indicatorHistory: count=${history.count} current.count=${current.count} last=${current.get(current.count - 1).value.toFixed(4)}`);

    // a plain history request into a JS array
    const bars = this.history(TradeBar, this.spy, 10, Resolution.Minute).toArray();
    this.debug(`history: ${bars.length} bars, first=${bars[0].endTime.toISOString()} lastClose=${bars[bars.length - 1].close}`);

    this._sma.updated.add((_s: any, point: IndicatorDataPoint) => { this.updates++; if (!this.smaReadyAt && this._sma.isReady) this.smaReadyAt = point.endTime.toISOString(); });

    const chart = new Chart('Workbench');
    chart.addSeries(new Series('SMA', SeriesType.Line, '$'));
    chart.addSeries(new Series('RSI', SeriesType.Line, ''));
    chart.addSeries(new CandlestickSeries('SPY', '$'));
    this.addChart(chart);
    this.setRuntimeStatistic('updates', '0');
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    this.window.add(bar);
    this.manualSma.update(bar.endTime, bar.close);
    this.closes.push(bar.close);
    if (this.closes.length > 10) this.closes.shift();

    if (this.time.getUTCMinutes() === 0) {
      this.plot('Workbench', 'SMA', this._sma.current.value);
      this.plot('Workbench', 'RSI', this._rsi);
      this.plot('Workbench', 'SPY', bar);
      this.setRuntimeStatistic('updates', String(this.updates));
    }

    if (!this.portfolio.invested && this._rsi.isReady && +this._rsi < 40 && this._sma.isReady && bar.close > +this._sma) { // relational operators need a number: unary plus reads the indicator's value
      this.setHoldings(this.spy, 0.5);
    } else if (this.portfolio.invested && +this._rsi > 70) {
      this.liquidate(this.spy);
    }
  }

  onEndOfDay(symbol: QCSymbol): void {
    if (!symbol.equals(this.spy) || !this.window.isReady) return;
    const expected = this.closes.reduce((a, b) => a + b, 0) / this.closes.length;
    this.debug(`eod ${this.time.toISOString().slice(0, 10)} sma=${this._sma.current.value.toFixed(4)} manual=${this.manualSma.current.value.toFixed(4)} js=${expected.toFixed(4)} ema=${(+this._ema).toFixed(4)} rsi=${(+this._rsi).toFixed(2)} macd=${this._macd.current.value.toFixed(4)} signal=${this._macd.signal.current.value.toFixed(4)} bbUpper=${this._bb.upperBand.current.value.toFixed(4)} atr=${(+this._atr).toFixed(4)} adx=${(+this._adx).toFixed(2)} stoK=${this._sto.stochK.current.value.toFixed(2)} vwap=${(+this._vwap).toFixed(4)} obv=${(+this._obv).toFixed(0)} psar=${(+this._psar).toFixed(4)} donUpper=${this.don.upperBand.current.value.toFixed(4)} kchMiddle=${this._kch.middleBand.current.value.toFixed(4)} roc=${(+this._roc).toFixed(6)} std=${(+this._std).toFixed(4)} max=${+this._max} min=${+this._min} wilr=${(+this._wilr).toFixed(2)} mom=${(+this._mom).toFixed(4)} tenkan=${this.ichi.tenkan.current.value.toFixed(4)} ratio=${(+this.ratio).toFixed(6)} smaOfRsi=${(+this.smaOfRsi).toFixed(2)} spread=${(+this.spread).toFixed(4)} hourly=${(+this.hourlySma).toFixed(4)} hourlyBars=${this.hourlyBars} window0=${this.window.get(0).close} window4=${this.window.get(4).close} windowCount=${this.window.count}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end updates=${this.updates} smaReadyAt=${this.smaReadyAt} invested=${this.portfolio.invested} orders=${this.transactions.ordersCount}`);
  }
}
