// The option Greek indicator helpers of QCAlgorithm in every spelling a user may reach for: the letter (d, g, t, r, v, iv) and
// the Greek letter as LEAN names it in C# (Δ, Γ, Θ, ρ, IV) or as the typings spell it in lower case (δ, γ, θ). One call contract and its put mirror on GOOG, both pricing models, a risk-free
// rate; after a day of minute bars every indicator must be ready with a finite value, and the spellings must agree.
export class GreekSpellingsWorkbench extends QCAlgorithm {
  private option!: QCSymbol;
  private indicators = new Map<string, IndicatorBase>();
  private failed: string[] = [];
  private created = false;

  initialize(): void {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(1_000_000);
    const option = this.addOption('GOOG', Resolution.Minute);
    option.setFilter((u: OptionFilterUniverse) => u.strikes(-1, 1).expiration(0, 10));
    this.option = option.symbol;
  }

  private make(name: string, fn: () => IndicatorBase): void {
    try { this.indicators.set(name, fn()); } catch (e) { this.failed.push(`${name}: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); }
  }

  onData(slice: Slice): void {
    if (this.created || !slice.optionChains.containsKey(this.option)) return;
    const chain = slice.optionChains.get(this.option);
    const under = chain.underlying.price;
    const contracts = [...chain].sort((a, b) => b.expiry.getTime() - a.expiry.getTime() || Math.abs(a.strike - under) - Math.abs(b.strike - under));
    const call = contracts.find((c) => c.right === OptionRight.Call);
    const put = call && contracts.find((c) => c.right === OptionRight.Put && c.strike === call.strike && c.expiry.getTime() === call.expiry.getTime());
    if (!call || !put) return;
    this.created = true;
    const s = call.symbol, m = put.symbol;
    this.debug(`contract ${s.value} strike=${call.strike} underlying=${chain.underlying.price} expiry=${call.expiry.toISOString().slice(0, 10)} bid=${call.bidPrice} ask=${call.askPrice} last=${call.lastPrice}`);
    const algo = this as unknown as Record<string, (...args: unknown[]) => IndicatorBase>;
    // the same contract, no mirror, defaults: the three spellings must agree
    this.make('d', () => this.d(s));
    this.make('δ', () => this.δ(s));
    this.make('Δ', () => algo['Δ'](s)); // the C# name, a capital Greek letter
    this.make('g', () => this.g(s));
    this.make('γ', () => this.γ(s));
    this.make('Γ', () => algo['Γ'](s));
    this.make('t', () => this.t(s));
    this.make('θ', () => this.θ(s));
    this.make('Θ', () => algo['Θ'](s));
    this.make('r', () => this.r(s));
    this.make('ρ', () => this.ρ(s));
    this.make('v', () => this.v(s));
    this.make('iv', () => this.iv(s));
    this.make('IV', () => algo['IV'](s)); // the C# name
    // the optional arguments: a put mirror, a risk-free rate, a dividend yield, the pricing models
    this.make('dMirror', () => this.d(s, m, 0.01));
    this.make('gModels', () => this.g(s, undefined, 0.01, 0, OptionPricingModelType.BinomialCoxRossRubinstein, OptionPricingModelType.BlackScholes));
    this.make('vMirror', () => this.v(s, m, null, null, OptionPricingModelType.BlackScholes, OptionPricingModelType.BlackScholes));
    this.make('ivMirror', () => this.iv(s, m, 0.01, 0, OptionPricingModelType.BlackScholes));
    // a skipped optional argument as null and as undefined must mean the same
    this.make('dNullRate', () => this.d(s, null, 0.01));
    this.make('dUndefinedRate', () => this.d(s, undefined, 0.01));
    this.make('dBlackScholes', () => this.d(s, undefined, undefined, undefined, OptionPricingModelType.BlackScholes)); // the letter helper with the model the Greek-letter helper defaults to
    this.make('rDaily', () => this.r(s, undefined, null, null, OptionPricingModelType.BlackScholes, null, Resolution.Daily));
  }

  onEndOfAlgorithm(): void {
    for (const f of this.failed) this.debug(`failed ${f}`);
    const v = (i: IndicatorBase) => Math.round(i.current.value * 1e4) / 1e4;
    for (const [name, i] of this.indicators) this.debug(`greek ${name}: type=${i.constructor.name} ready=${i.isReady} value=${v(i)}`);
    const same = (a: string, b: string) => this.indicators.has(a) && this.indicators.has(b) && v(this.indicators.get(a)!) === v(this.indicators.get(b)!);
    this.debug(`end created=${this.indicators.size} failed=${this.failed.length} allReady=${[...this.indicators.values()].every((i) => i.isReady)} allFinite=${[...this.indicators.values()].every((i) => Number.isFinite(i.current.value))} d=${same('δ', 'Δ')} g=${same('γ', 'Γ')} t=${same('θ', 'Θ')} iv=${same('iv', 'IV')} letterDefaultsToStyleModel=${!same('d', 'δ') && same('dBlackScholes', 'δ') && !same('r', 'ρ') && same('rDaily', 'ρ')} nullIsUndefined=${same('dNullRate', 'dUndefinedRate')}`);
  }
}
