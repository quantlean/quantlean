// Port of Algorithm.Python/CustomWarmUpPeriodIndicatorAlgorithm.py: custom indicators written in TypeScript (JsIndicator ≈ PythonIndicator).
// The Python version also checks a duck-typed indicator that does not inherit from PythonIndicator; TypeScript classes extend JsIndicator.
export class CustomWarmUpPeriodIndicatorAlgorithm extends QCAlgorithm {
  private customNotWarmUp!: CSMANotWarmUp;
  private customWarmUp!: CSMAWithWarmUp;
  private customNotInherit!: CustomSMA;
  private csharpIndicator!: SimpleMovingAverage;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.addEquity('SPY', Resolution.Second);

    this.customNotWarmUp = new CSMANotWarmUp('custom_not_warm_up', 60);
    this.customWarmUp = new CSMAWithWarmUp('custom_warm_up', 60);
    this.customNotInherit = new CustomSMA('custom_not_inherit', 60);
    this.csharpIndicator = new SimpleMovingAverage('csharp_indicator', 60);

    this.registerIndicator('SPY', this.customWarmUp, Resolution.Minute);
    this.registerIndicator('SPY', this.customNotWarmUp, Resolution.Minute);
    this.registerIndicator('SPY', this.customNotInherit, Resolution.Minute);
    this.registerIndicator('SPY', this.csharpIndicator, Resolution.Minute);

    this.warmUpIndicator('SPY', this.customWarmUp, Resolution.Minute);
    assert(this.customWarmUp.isReady, 'custom_warm_up indicator was expected to be ready');
    assert(this.customWarmUp.samples === 60, 'custom_warm_up indicator was expected to have processed 60 datapoints already');

    // no WarmUpPeriod defined: LEAN skips the warm up
    this.warmUpIndicator('SPY', this.customNotWarmUp, Resolution.Minute);
    assert(!this.customNotWarmUp.isReady, "custom_not_warm_up indicator wasn't expected to be warmed up");
    assert(this.customNotWarmUp.warmUpPeriod === 0, 'custom_not_warm_up indicator WarmUpPeriod parameter was expected to be 0');

    this.warmUpIndicator('SPY', this.customNotInherit, Resolution.Minute);
    assert(this.customNotInherit.isReady, 'custom_not_inherit indicator was expected to be ready');
    assert(this.customNotInherit.samples === 60, 'custom_not_inherit indicator was expected to have processed 60 datapoints already');

    this.warmUpIndicator('SPY', this.csharpIndicator, Resolution.Minute);
    assert(this.csharpIndicator.isReady, 'csharp_indicator indicator was expected to be ready');
    assert(this.csharpIndicator.samples === 60, 'csharp_indicator indicator was expected to have processed 60 datapoints already');
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings('SPY', 1);
    }

    if (this.time.getUTCSeconds() === 0) {
      let diff = Math.abs(this.customNotWarmUp.current.value - this.customWarmUp.current.value);
      diff += Math.abs(this.customNotInherit.value - this.customNotWarmUp.current.value);
      diff += Math.abs(this.customNotInherit.value - this.customWarmUp.current.value);
      diff += Math.abs(this.csharpIndicator.current.value - this.customWarmUp.current.value);
      diff += Math.abs(this.csharpIndicator.current.value - this.customNotWarmUp.current.value);
      diff += Math.abs(this.csharpIndicator.current.value - this.customNotInherit.value);

      assert(this.customNotWarmUp.isReady === (this.customNotWarmUp.samples >= 60),
        'custom_not_warm_up indicator was expected to be ready when the number of samples were bigger that its WarmUpPeriod parameter');
      assert(diff <= 1e-10 || !this.customNotWarmUp.isReady, `The values of the indicators are not the same. Indicators difference is ${diff}`);
    }
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** Simple moving average without a WarmUpPeriod */
class CSMANotWarmUp extends JsIndicator {
  value = 0;
  private readonly queue: number[] = [];
  private readonly period: number;

  constructor(name: string, period: number) {
    super(name);
    this.period = period;
  }

  update(input: IBaseData): boolean {
    this.queue.unshift(input.value);
    if (this.queue.length > this.period) this.queue.pop();
    const count = this.queue.length;
    this.value = this.queue.reduce((a, b) => a + b, 0) / count;
    return count === this.period;
  }
}

/** Simple moving average with a WarmUpPeriod */
class CSMAWithWarmUp extends CSMANotWarmUp {
  constructor(name: string, period: number) {
    super(name, period);
    this.warmUpPeriod = period;
  }
}

/** Simple moving average that tracks its own ready flag and sample count */
class CustomSMA extends JsIndicator {
  value = 0;
  private _isReady = false;
  get isReady(): boolean { return this._isReady; } // IsReady is abstract in IndicatorBase: the typings declare it as an accessor
  private readonly queue: number[] = [];
  private readonly period: number;

  constructor(name: string, period: number) {
    super(name);
    this.period = period;
    this.warmUpPeriod = period;
  }

  update(input: IBaseData): boolean {
    this.queue.unshift(input.value);
    if (this.queue.length > this.period) this.queue.pop();
    const count = this.queue.length;
    this.value = this.queue.reduce((a, b) => a + b, 0) / count;
    if (count === this.period) this._isReady = true;
    return this.isReady;
  }
}
