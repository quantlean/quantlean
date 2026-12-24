// Indicators are created with the helper methods of QCAlgorithm (this.sma, this.ema, this.rsi, this.bb, ...). They update
// automatically from the subscription. setWarmUp feeds history before the start date so they are ready on the first bar.
export class IndicatorCrossover extends QCAlgorithm {
  private spy!: QCSymbol;
  private fast!: ExponentialMovingAverage;
  private slow!: SimpleMovingAverage;
  private strength!: RelativeStrengthIndex;
  private bands!: BollingerBands;
  private updates = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 8);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    this.fast = this.ema(this.spy, 20, Resolution.Minute);
    this.slow = this.sma(this.spy, 60, Resolution.Minute);
    this.strength = this.rsi(this.spy, 14, MovingAverageType.Wilders, Resolution.Minute);
    this.bands = this.bb(this.spy, 20, 2, MovingAverageType.Simple, Resolution.Minute);

    // an indicator event: fires on every update with the new value
    this.slow.updated.add((_sender: any, updated: IndicatorDataPoint) => { this.updates++; });

    // one trading day of minute bars before the start date, so every indicator is ready on 2013-10-08
    this.setWarmUp(TimeSpan.fromDays(1));
  }

  onData(data: Slice): void {
    if (this.isWarmingUp || !this.slow.isReady || !this.bands.isReady) return;
    const price = data.bars.get(this.spy)?.close;
    if (price === undefined) return;

    this.plot('Trend', 'fast', this.fast.current.value);
    this.plot('Trend', 'slow', this.slow.current.value);
    this.plot('RSI', 'rsi', this.strength.current.value);

    if (!this.portfolio.invested && this.fast.current.value > this.slow.current.value && this.strength.current.value < 70) {
      this.setHoldings(this.spy, 1);
      this.debug(`${this.time.toISOString()} long: fast ${this.fast.current.value.toFixed(2)} > slow ${this.slow.current.value.toFixed(2)}, rsi ${this.strength.current.value.toFixed(1)}`);
    } else if (this.portfolio.invested && price > this.bands.upperBand.current.value) {
      this.liquidate(this.spy);
      this.debug(`${this.time.toISOString()} exit above the upper band ${this.bands.upperBand.current.value.toFixed(2)}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`slow SMA updated ${this.updates} times; last RSI ${this.strength.current.value.toFixed(1)}`);
  }
}
