// Every indicator helper of QCAlgorithm (sma, bb, sto, arima, ...) that the API manifest lists, created through the bridge with
// plausible arguments for its required parameters (the symbol, periods, factors, a moving average type), then checked after
// two days of minute bars: created, ready, a finite value. What cannot be built from a Symbol and numbers is skipped and listed.
import manifest from '../../../api-manifest.json';

type Param = { name: string; type: { n: string; a?: { n: string }[] }; optional?: boolean };
type Method = { name: string; params: Param[]; returns?: { n: string } };
type ManifestType = { fullName: string; name: string; kind: string; methods: Method[]; values?: Record<string, number> };
const types = (manifest as { types: ManifestType[] }).types;
const algorithmType = types.find((t) => t.fullName === 'QuantConnect.Algorithm.QCAlgorithm')!;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));

export class IndicatorSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private created: { name: string; indicator: IIndicator; args: string }[] = [];
  private skipped: string[] = [];
  private failed: string[] = [];

  private ibm!: QCSymbol;
  private reference!: IIndicator;

  /** an argument for a required parameter: symbols alternate (a pair indicator wants two), periods grow (fast < slow), factors stay small */
  private argumentFor(p: Param, index: number, used: { symbols: number; ints: number }): unknown {
    const n = p.type.n === 'System.Nullable`1' ? p.type.a![0].n : p.type.n;
    if (n === 'QuantConnect.Symbol') return used.symbols++ === 0 ? this.spy : this.ibm;
    if (n === 'System.Int32') return /order$/i.test(p.name) ? 1 : /^diff/i.test(p.name) ? 0 : /^(d|k)Period$/i.test(p.name) ? 3 : 10 * ++used.ints;
    if (n === 'System.Decimal' || n === 'System.Double') return /^k$|deviation|sensitivity/i.test(p.name) ? 2 : 0.5;
    if (n === 'System.Boolean') return true;
    if (n === 'QuantConnect.Resolution') return Resolution.Minute;
    if (n === 'QuantConnect.Indicators.IIndicator' || n === 'QuantConnect.Indicators.IndicatorBase') return this.reference;
    const enumType = types.find((t) => t.fullName === n && t.kind === 'enum');
    if (enumType?.values) return (globalThis as unknown as Record<string, Record<string, unknown>>)[enumType.name]?.[Object.keys(enumType.values)[0]]; // the first member of the enum
    return undefined;
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.reference = new SimpleMovingAverage('reference', 5); // not registered: a composite (TSIC) updates its signal itself
    const helpers = algorithmType.methods.filter((m) => m.params.length > 0 && m.params[0].type.n === 'QuantConnect.Symbol' && /^QuantConnect\.Indicators\./.test(m.returns?.n ?? ''));
    const byName = new Map<string, Method[]>();
    for (const h of helpers) { if (!byName.has(h.name)) byName.set(h.name, []); byName.get(h.name)!.push(h); }
    const only = new RegExp(this.getParameter('only', '.')); // a bisection aid: which helpers to create
    for (const [name, overloads] of [...byName].sort(([a], [b]) => a.localeCompare(b))) {
      if (!only.test(name)) continue;
      // the overload with the fewest required parameters that can all be supplied
      const candidates = overloads.map((o) => ({ o, required: o.params.filter((p) => !p.optional) })).sort((a, b) => a.required.length - b.required.length);
      const argumentsOf = (required: Param[]) => { const used = { symbols: 0, ints: 0 }; return required.map((p, i) => this.argumentFor(p, i, used)); };
      const usable = candidates.find((c) => argumentsOf(c.required).every((a) => a !== undefined));
      if (!usable) { this.skipped.push(`${name}(${candidates[0].required.map((p) => p.type.n.split('.').pop()).join(',')})`); continue; }
      const args = argumentsOf(usable.required);
      const method = (this as unknown as Record<string, (...a: unknown[]) => IIndicator>)[lowerFirst(name)];
      try {
        if (typeof method !== 'function') throw new TypeError(`${lowerFirst(name)} is not a function on the algorithm`);
        const indicator = method.apply(this, args);
        this.created.push({ name, indicator, args: args.map((a) => (a === this.spy ? 'spy' : a === this.ibm ? 'ibm' : a === this.reference ? 'sma' : String(a))).join(',') });
      } catch (e) {
        this.failed.push(`${name}(${args.map((a) => (a === this.spy ? 'spy' : a === this.ibm ? 'ibm' : a === this.reference ? 'sma' : String(a))).join(',')}): ${String((e as Error).message).split('\n')[0].slice(0, 160)}`);
      }
    }
  }

  onEndOfAlgorithm(): void {
    let ready = 0, finite = 0;
    const notReady: string[] = [];
    const nonFinite: string[] = [];
    for (const { name, indicator } of this.created) {
      let isReady = false, value = NaN;
      try { isReady = indicator.isReady; value = indicator.current.value; } catch (e) { this.failed.push(`${name} read: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); continue; }
      if (isReady) ready++; else notReady.push(name);
      if (Number.isFinite(value)) finite++; else nonFinite.push(name);
    }
    for (const f of this.failed) this.debug(`failed ${f}`);
    this.debug(`skipped ${this.skipped.join(' ')}`);
    this.debug(`notReady ${notReady.join(' ')}`);
    this.debug(`nonFinite ${nonFinite.join(' ')}`);
    this.debug(`end helpers=${this.created.length + this.failed.length + this.skipped.length} created=${this.created.length} failed=${this.failed.length} skipped=${this.skipped.length} ready=${ready} finite=${finite}`);
  }
}
