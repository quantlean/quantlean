// Indicators written in TypeScript on LEAN's bases: an Indicator with its own isReady and computeNextValue, a
// WindowIndicator using the window handed in, reset(), registration on a symbol and on a consolidator, warm-up from
// history, composition with IndicatorExtensions, indicatorHistory, and the updated event of a JS indicator.

/** the average of the last `period` closes, like SMA, kept in a JS array */
class JsAverage extends Indicator {
  private readonly values: number[] = [];
  private readonly period: number;
  public computed = 0;
  public resets = 0;
  constructor(name: string, period: number) { super(name); this.period = period; }
  get isReady(): boolean { return this.values.length >= this.period; }
  protected computeNextValue(input: IndicatorDataPoint): number {
    this.computed++;
    this.values.push(input.value);
    if (this.values.length > this.period) this.values.shift();
    return this.values.reduce((a, b) => a + b, 0) / this.values.length;
  }
  reset(): void { this.values.length = 0; this.resets++; super.reset(); }
}

/** the range (max - min) of the last `period` values, kept in LEAN's RollingWindow; generic bases (WindowIndicator<T>) cannot be
 * extended from TypeScript, so the window is a field */
class JsRange extends Indicator {
  public computed = 0;
  // not `window`: WindowBase.Window is a virtual property of the base, a JS field of that name would override it
  private readonly values: RollingWindow<number>;
  constructor(name: string, period: number) { super(name); this.values = new RollingWindow<number>(period); }
  get isReady(): boolean { return this.values.isReady; }
  protected computeNextValue(input: IndicatorDataPoint): number {
    this.computed++;
    this.values.add(input.value);
    let max = -Infinity;
    let min = Infinity;
    for (const v of this.values) { max = Math.max(max, v); min = Math.min(min, v); }
    return max - min;
  }
}

/** a JS field named like a virtual property of the managed base (`window` vs WindowBase.Window) is taken as its override: the
 * error must say so */
class JsShadowing extends Indicator {
  // @ts-expect-error the typings see the clash too: Indicator.window is RollingWindow<IndicatorDataPoint>; the test is about the runtime message
  private window = new RollingWindow<number>(3);
  constructor() { super('shadowing'); }
  get isReady(): boolean { return true; }
  protected computeNextValue(input: IndicatorDataPoint): number { this.window.add(input.value); return input.value; }
}

/** declares warmUpPeriod: WarmUpIndicator() warms it from history like a LEAN indicator */
class JsWarmable extends Indicator {
  public readonly warmUpPeriod: number;
  public computed = 0;
  private sum = 0;
  private readonly values: number[] = [];
  constructor(name: string, period: number) { super(name); this.warmUpPeriod = period; }
  get isReady(): boolean { return this.values.length >= this.warmUpPeriod; }
  protected computeNextValue(input: IndicatorDataPoint): number {
    this.computed++;
    this.values.push(input.value);
    this.sum += input.value;
    if (this.values.length > this.warmUpPeriod) this.sum -= this.values.shift()!;
    return this.sum / this.values.length;
  }
}

/** a bar indicator: the true range of a trade bar against the previous close (TradeBarIndicator feeds whole bars) */
class JsTrueRange extends TradeBarIndicator {
  public computed = 0;
  private previousClose = 0;
  constructor(name: string) { super(name); }
  get isReady(): boolean { return this.computed > 1; }
  protected computeNextValue(input: TradeBar): number {
    this.computed++;
    const tr = this.previousClose === 0 ? input.high - input.low : Math.max(input.high - input.low, Math.abs(input.high - this.previousClose), Math.abs(input.low - this.previousClose));
    this.previousClose = input.close;
    return tr;
  }
}

export class CustomIndicatorWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private average!: JsAverage;
  private range!: JsRange;
  private trueRange!: JsTrueRange;
  private hourlyAverage!: JsAverage;
  private warmed!: JsAverage;
  private smoothed!: IndicatorBase;
  private updates = 0;
  private lines: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    this.average = new JsAverage('js average', 10);
    this.registerIndicator(this.spy, this.average, Resolution.Minute);
    this.average.updated.add((_s: unknown, point: IndicatorDataPoint) => { this.updates++; });

    this.range = new JsRange('js range', 20);
    this.registerIndicator(this.spy, this.range, Resolution.Minute, (bar: IBaseData) => (bar as TradeBar).high);
    this.trueRange = new JsTrueRange('js true range');
    this.registerIndicator(this.spy, this.trueRange, Resolution.Minute);

    const hourly = new TradeBarConsolidator(TimeSpan.fromHours(1));
    this.subscriptionManager.addConsolidator(this.spy, hourly);
    this.hourlyAverage = new JsAverage('js hourly average', 3);
    this.registerIndicator(this.spy, this.hourlyAverage, hourly);

    this.warmed = new JsAverage('js warmed', 10);
    this.warmUpIndicator(this.spy, this.warmed, Resolution.Minute);
    this.lines.push(`warmed without period isReady=${this.warmed.isReady} samples=${this.warmed.samples} computed=${this.warmed.computed}`);
    const warmable = new JsWarmable('js warmable', 10);
    this.warmUpIndicator(this.spy, warmable, Resolution.Minute);
    const reference = new SimpleMovingAverage('reference', 10);
    this.warmUpIndicator(this.spy, reference, Resolution.Minute);
    this.lines.push(`warmable isReady=${warmable.isReady} samples=${warmable.samples} computed=${warmable.computed} value=${warmable.current.value.toFixed(4)} reference=${reference.current.value.toFixed(4)} referenceSamples=${reference.samples}`);
    try {
      const shadowing = new JsShadowing();
      shadowing.update(new IndicatorDataPoint(this.time, 1));
      this.lines.push('shadowing: no error');
    } catch (e) {
      this.lines.push(`shadowing error: ${String((e as Error).message).split('\n')[0].slice(0, 220)}`);
    }

    // composition: LEAN's EMA over the JS indicator's output
    this.smoothed = IndicatorExtensions.ema(this.average, 5);
    const history = this.indicatorHistory(new JsAverage('js history', 10), this.spy, 30, Resolution.Minute);
    this.lines.push(`indicatorHistory count=${history.count} last=${history.current.get(history.current.count - 1).value.toFixed(4)}`);
    this.lines.push(`types average=${this.average.constructor.name} managedName=${this.average.name} isIndicator=${this.average instanceof Indicator} isIndicatorBase=${this.average instanceof IndicatorBase} trueRangeIsBar=${this.trueRange instanceof TradeBarIndicator}`);
  }

  onEndOfDay(symbol: QCSymbol): void {
    const sma = this.history(this.spy, 10, Resolution.Minute).toArray().reduce((a, b) => a + b.close, 0) / 10;
    this.lines.push(`eod ${this.time.toISOString().slice(0, 10)} average=${this.average.current.value.toFixed(4)} manual=${sma.toFixed(4)} ready=${this.average.isReady} samples=${this.average.samples} computed=${this.average.computed} range=${this.range.current.value.toFixed(4)} rangeReady=${this.range.isReady} rangeComputed=${this.range.computed} trueRange=${this.trueRange.current.value.toFixed(4)} trueRangeReady=${this.trueRange.isReady} trueRangeComputed=${this.trueRange.computed} hourly=${this.hourlyAverage.current.value.toFixed(4)} hourlySamples=${this.hourlyAverage.samples} smoothed=${this.smoothed.current.value.toFixed(4)} smoothedReady=${this.smoothed.isReady} updates=${this.updates}`);
    if (this.time.getUTCDate() === 7) { this.average.reset(); this.lines.push(`after reset ready=${this.average.isReady} samples=${this.average.samples} resets=${this.average.resets} value=${this.average.current.value}`); }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(l);
  }
}
