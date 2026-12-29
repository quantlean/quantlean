// Every IndicatorExtensions method (the composition helpers LEAN's Python users reach as IndicatorExtensions.Of, .Plus, ...):
// chains over a registered moving average, arithmetic with constants and with other indicators, the typed and untyped `of`,
// weightedBy, and update(); the identities the test checks (sma + 1, 2 * sma, sma - sma = 0, sma / sma = 1) hold on the last bar.
export class IndicatorExtensionsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private avg!: SimpleMovingAverage;
  private chains = new Map<string, IndicatorBase>();
  private manualRoc!: RateOfChange;
  private manualUpdates = 0;
  private failed: string[] = [];
  private chain(name: string, make: () => IndicatorBase): void { try { this.chains.set(name, make()); } catch (e) { this.failed.push(`${name}: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.avg = this.sma(this.spy, 10, Resolution.Minute);
    const volume = new Identity('volume');
    this.registerIndicator(this.spy, volume, Resolution.Minute, (bar: IBaseData) => (bar as TradeBar).volume);
    const ema = IndicatorExtensions.ema(this.avg, 5);
    this.chains.set('ema', ema);
    this.chain('sma', () => IndicatorExtensions.sma(this.avg, 5));
    this.chain('max', () => IndicatorExtensions.max(this.avg, 5));
    this.chain('min', () => IndicatorExtensions.min(this.avg, 5));
    this.chain('plusConst', () => IndicatorExtensions.plus(this.avg, 1));
    this.chain('plusInd', () => IndicatorExtensions.plus(this.avg, ema));
    this.chain('minusConst', () => IndicatorExtensions.minus(this.avg, 1));
    this.chain('minusSelf', () => IndicatorExtensions.minus(this.avg, this.avg, 'sma-sma'));
    this.chain('timesConst', () => IndicatorExtensions.times(this.avg, 2));
    this.chain('timesInd', () => IndicatorExtensions.times(this.avg, ema));
    this.chain('overConst', () => IndicatorExtensions.over(this.avg, 2));
    this.chain('overSelf', () => IndicatorExtensions.over(this.avg, this.avg));
    this.chain('ofRoc', () => IndicatorExtensions.of(new RateOfChange('roc-of-sma', 3), this.avg));
    this.chain('ofTyped', () => IndicatorExtensions.of(Momentum, new Momentum('mom-of-sma', 3), this.avg, true));
    this.chain('weightedBy', () => IndicatorExtensions.weightedBy(this.avg, volume, 5));
    // the same rate of change fed by hand from the moving average's updates, to compare with `of`
    this.manualRoc = new RateOfChange('manual-roc', 3);
    this.avg.updated.add((sender: object, point: IndicatorDataPoint) => { this.manualUpdates++; IndicatorExtensions.update(this.manualRoc, point.endTime, point.value); });
  }

  onEndOfAlgorithm(): void {
    for (const f of this.failed) this.debug(`failed ${f}`);
    const v = (i: IndicatorBase) => Math.round(i.current.value * 1e6) / 1e6;
    const s = v(this.avg);
    for (const [name, chain] of this.chains) this.debug(`chain ${name}: ready=${chain.isReady} samples=${chain.samples} value=${v(chain)} type=${chain.constructor.name}`);
    const get = (name: string) => v(this.chains.get(name)!);
    this.debug(`identities plus=${get('plusConst') === Math.round((s + 1) * 1e6) / 1e6} minus=${get('minusConst') === Math.round((s - 1) * 1e6) / 1e6} minusSelf=${get('minusSelf')} times=${get('timesConst') === Math.round(2 * s * 1e6) / 1e6} overConst=${get('overConst') === Math.round(s / 2 * 1e6) / 1e6} overSelf=${get('overSelf')} plusInd=${get('plusInd') === Math.round((s + get('ema')) * 1e6) / 1e6} ofEqualsManual=${get('ofRoc') === v(this.manualRoc)}`);
    this.debug(`end sma=${s} smaSamples=${this.avg.samples} manualUpdates=${this.manualUpdates} manualRoc=${v(this.manualRoc)} chains=${this.chains.size} allReady=${[...this.chains.values()].every((c) => c.isReady)} allFinite=${[...this.chains.values()].every((c) => Number.isFinite(c.current.value))}`);
  }
}
