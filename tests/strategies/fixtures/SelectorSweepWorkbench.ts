// Two kinds of delegate crossing swept from the manifest: every indicator helper of QCAlgorithm called with its optional
// `selector` function supplied (a Func<IBaseData, decimal>, Func<IBaseData, TradeBar>, Func<IBaseData, IBaseDataBar>, ... each
// a different delegate type the bridge builds from a JS function), and every event of the objects a strategy holds
// subscribed and unsubscribed. After two days of minute bars the indicators must be ready with finite values.
import manifest from '../../../api-manifest.json';

type TypeRef = { n?: string; a?: TypeRef[] };
type Param = { name: string; type: TypeRef; optional?: boolean };
type Method = { name: string; params: Param[]; returns?: { n: string } };
type ManifestType = { fullName: string; name: string; kind: string; base?: { n: string }; methods: Method[]; events?: { name: string; type: TypeRef }[]; values?: Record<string, number> };
const types = (manifest as { types: ManifestType[] }).types;
const byFullName = new Map(types.map((t) => [t.fullName, t]));
const algorithmType = byFullName.get('QuantConnect.Algorithm.QCAlgorithm')!;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|Marshal|MemberResolver|delegate/i;

export class SelectorSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private created: { name: string; selector: string; indicator: IIndicator }[] = [];
  private failed: string[] = [];
  private skipped: string[] = [];
  private events: string[] = [];
  private selectorCalls = 0;

  private selectorFor(type: TypeRef): { fn: unknown; kind: string } | null {
    if (type.n !== 'System.Func`2' || !type.a || type.a.length !== 2) return null;
    const input = type.a[0].n, output = type.a[1].n;
    if (input !== 'QuantConnect.Data.IBaseData') return null;
    const count = () => { this.selectorCalls++; };
    if (output === 'System.Decimal') return { fn: (x: IBaseData) => { count(); return x.value; }, kind: 'decimal' };
    if (output === 'QuantConnect.Data.Market.TradeBar' || output === 'QuantConnect.Data.Market.IBaseDataBar' || output === 'QuantConnect.Data.IBaseData') return { fn: (x: IBaseData) => { count(); return x; }, kind: (output.split('.').pop() ?? '') };
    if (output === 'System.Boolean') return { fn: (x: IBaseData) => { count(); return x.value > 0; }, kind: 'bool' };
    return null;
  }

  private argumentFor(p: Param, used: { symbols: number; ints: number }): unknown {
    const n = p.type.n === 'System.Nullable`1' ? p.type.a![0].n : p.type.n;
    if (!n) return undefined;
    switch (n) {
      case 'QuantConnect.Symbol': return used.symbols++ === 0 ? this.spy : this.ibm;
      case 'System.Int32': return /order$/i.test(p.name) ? 1 : /^diff/i.test(p.name) ? 0 : /^(d|k)Period$/i.test(p.name) ? 3 : 10 * ++used.ints;
      case 'System.Decimal': case 'System.Double': return /sensitivity/i.test(p.name) ? 0.5 : /^k$|deviation/i.test(p.name) ? 2 : 0.5;
      case 'System.Boolean': return true;
      case 'QuantConnect.Resolution': return Resolution.Minute;
      case 'QuantConnect.Indicators.IIndicator': case 'QuantConnect.Indicators.IndicatorBase': return new SimpleMovingAverage('reference', 5);
    }
    const t = byFullName.get(n);
    if (t?.kind === 'enum' && t.values) return (globalThis as unknown as Record<string, Record<string, unknown>>)[t.name]?.[Object.keys(t.values)[0]];
    return undefined;
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    const helpers = algorithmType.methods.filter((m) => m.params.length > 0 && m.params[0].type.n === 'QuantConnect.Symbol' && /^QuantConnect\.Indicators\./.test(m.returns?.n ?? ''));
    const byName = new Map<string, Method[]>();
    for (const h of helpers) { if (!byName.has(h.name)) byName.set(h.name, []); byName.get(h.name)!.push(h); }
    for (const [name, overloads] of [...byName].sort(([a], [b]) => a.localeCompare(b))) {
      // the overload with the fewest required parameters that has a selector we can write; every parameter up to the selector is supplied
      const options = overloads.map((o) => ({ o, selectorIndex: o.params.findIndex((p) => p.optional && this.selectorFor(p.type)), required: o.params.filter((p) => !p.optional).length })).filter((c) => c.selectorIndex >= 0).sort((a, b) => a.required - b.required);
      let done = false;
      for (const c of options) {
        const used = { symbols: 0, ints: 0 };
        const args = c.o.params.slice(0, c.selectorIndex + 1).map((p, i) => (i === c.selectorIndex ? this.selectorFor(p.type)!.fn : this.argumentFor(p, used)));
        if (args.some((a) => a === undefined)) continue;
        const selector = this.selectorFor(c.o.params[c.selectorIndex].type)!.kind;
        try {
          const indicator = ((this as unknown as Record<string, (...a: unknown[]) => IIndicator>)[lowerFirst(name)]).apply(this, args);
          this.created.push({ name, selector, indicator });
        } catch (e) {
          this.failed.push(`${name}[${selector}]: ${String((e as Error).message).split('\n')[0].slice(0, 140)}`);
        }
        done = true;
        break;
      }
      if (!done) this.skipped.push(name);
    }
    // events of the objects a strategy holds: subscribe and unsubscribe a JS handler through each managed event
    const sma = this.sma(this.spy, 5);
    const consolidator = this.resolveConsolidator(this.spy, Resolution.Minute);
    for (const [label, obj, fullName] of [['algorithm', this, 'QuantConnect.Algorithm.QCAlgorithm'], ['securities', this.securities, 'QuantConnect.Securities.SecurityManager'], ['indicator', sma, 'QuantConnect.Indicators.SimpleMovingAverage'], ['consolidator', consolidator, 'QuantConnect.Data.Consolidators.IdentityDataConsolidator`1'], ['portfolio', this.portfolio, 'QuantConnect.Securities.SecurityPortfolioManager'], ['transactions', this.transactions, 'QuantConnect.Securities.SecurityTransactionManager'], ['universeManager', this.universeManager, 'QuantConnect.Securities.UniverseManager'], ['notify', this.notify, 'QuantConnect.Notifications.NotificationManager']] as [string, object, string][]) {
      let t: ManifestType | undefined = byFullName.get(fullName);
      const seen = new Set<string>();
      while (t) {
        for (const e of t.events ?? []) {
          if (seen.has(e.name)) continue;
          seen.add(e.name);
          const handler = () => {};
          try {
            const ev = (obj as Record<string, { add: (h: unknown) => void; remove: (h: unknown) => void }>)[lowerFirst(e.name)];
            ev.add(handler);
            ev.remove(handler);
            this.events.push(`${label}.${lowerFirst(e.name)}:ok`);
          } catch (err) {
            this.events.push(`${label}.${lowerFirst(e.name)}:${String((err as Error).message).split('\n')[0].slice(0, 80)}`);
          }
        }
        t = t.base ? byFullName.get(t.base.n) : undefined;
      }
    }
  }

  onEndOfAlgorithm(): void {
    let ready = 0, finite = 0;
    const notReady: string[] = [];
    for (const { name, indicator } of this.created) {
      if (indicator.isReady) ready++; else notReady.push(name);
      if (Number.isFinite(indicator.current.value)) finite++;
    }
    const bridge = this.failed.filter((f) => BRIDGE_ERROR.test(f));
    for (const f of this.failed) this.debug(`${bridge.includes(f) ? 'bridge' : 'lean'} ${f}`);
    this.debug(`events ${this.events.join(' ')}`);
    this.debug(`skipped ${this.skipped.join(' ')}`);
    this.debug(`notReady ${notReady.join(' ')}`);
    this.debug(`kinds ${[...this.created.reduce((m, c) => m.set(c.selector, (m.get(c.selector) ?? 0) + 1), new Map<string, number>())].map(([k, v]) => `${k}=${v}`).join(' ')}`);
    this.debug(`end created=${this.created.length} failed=${this.failed.length} bridge=${bridge.length} skipped=${this.skipped.length} ready=${ready} finite=${finite} selectorCalls=${this.selectorCalls} events=${this.events.length} eventsOk=${this.events.filter((e) => e.endsWith(':ok')).length}`);
  }
}
