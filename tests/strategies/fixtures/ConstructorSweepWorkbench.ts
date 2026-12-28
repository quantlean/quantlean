// Constructs every global type of the indicator, data, order, security, framework and scheduling namespaces whose shortest
// public constructor takes only what a strategy can supply (names, numbers, a Symbol, a date, a span, an enum, an indicator),
// then reads its toString(): what fails must be LEAN's own rule (a period of 10 is too short for this indicator), never a
// bridge failure (a missing constructor on the proxy, an argument that does not convert, a bad handle).
import manifest from '../../../api-manifest.json';

type Param = { name: string; type: { n: string; a?: { n: string }[] }; optional?: boolean };
type Ctor = { params: Param[]; protected?: boolean };
type ManifestType = { fullName: string; name: string; ns: string; kind: string; ctors?: Ctor[]; values?: Record<string, number> };
const m = manifest as { globals: { name: string; fullName: string }[]; types: ManifestType[] };
const byFullName = new Map(m.types.map((t) => [t.fullName, t]));
const NAMESPACES = /^QuantConnect\.(Indicators|Data|Orders|Securities|Algorithm\.Framework|Scheduling)(\.|$)|^QuantConnect$/;
// engine plumbing and anything that reaches outside the strategy is not a thing a strategy constructs
const EXCLUDED = /Manager$|Handler|Provider|Factory|Reader|Writer|Engine|Thread|Download|Api|Client|Server|Queue|Stream|Database|Cache$|Store|Feed|Synchronizer|Wrapper|Python|Enumerator|Exception/;
const BRIDGE_ERROR = /is not a constructor|is not a function|Cannot read properties|is not a member|No constructor|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|Marshal|MemberResolver|JsSubclass/i;

export class ConstructorSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;

  private ibm!: QCSymbol;

  /** an argument for a required parameter: symbols alternate (pair indicators want two), integers grow (fast stays below slow) */
  private argumentFor(p: Param, used: { symbols: number; ints: number }): unknown {
    const n = p.type.n === 'System.Nullable`1' ? p.type.a![0].n : p.type.n;
    switch (n) {
      case 'QuantConnect.Symbol': return used.symbols++ === 0 ? this.spy : this.ibm;
      case 'System.String': return 'sweep';
      case 'System.Int32': case 'System.Int64': return 10 * ++used.ints;
      case 'System.Decimal': case 'System.Double': case 'System.Single': return 1.5;
      case 'System.Boolean': return true;
      case 'System.DateTime': return new Date(Date.UTC(2013, 9, 7, 10));
      case 'System.TimeSpan': return TimeSpan.fromMinutes(1);
      case 'QuantConnect.Resolution': return Resolution.Minute;
      case 'QuantConnect.Indicators.IIndicator': case 'QuantConnect.Indicators.IndicatorBase': return new SimpleMovingAverage('reference', 5);
    }
    const t = byFullName.get(n);
    if (t?.kind === 'enum' && t.values) return (globalThis as unknown as Record<string, Record<string, unknown>>)[t.name]?.[Object.keys(t.values)[0]];
    return undefined;
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    const globals = globalThis as unknown as Record<string, unknown>;
    let candidates = 0, created = 0, skipped = 0;
    const bridgeErrors: string[] = [];
    const leanErrors: string[] = [];
    const noGlobal: string[] = [];
    for (const g of m.globals) {
      const t = byFullName.get(g.fullName);
      if (!t || t.kind !== 'class' || !NAMESPACES.test(t.ns) || EXCLUDED.test(t.name)) continue;
      if (t.ns.startsWith('QuantConnect.Data.Fundamental')) continue; // the thousands of fundamental fields come from data, their empty constructors are not for a strategy
      const ctors = (t.ctors ?? []).filter((c) => !c.protected);
      if (!ctors.length) continue;
      candidates++;
      const options = ctors.map((c) => c.params.filter((p) => !p.optional)).sort((a, b) => a.length - b.length);
      const argumentsOf = (ps: Param[]) => { const used = { symbols: 0, ints: 0 }; return ps.map((p) => this.argumentFor(p, used)); };
      const required = options.find((ps) => argumentsOf(ps).every((a) => a !== undefined));
      if (!required) { skipped++; continue; }
      const cls = globals[g.name];
      if (typeof cls !== 'function') { noGlobal.push(g.name); continue; }
      const args = argumentsOf(required);
      try {
        const instance = new (cls as new (...a: unknown[]) => unknown)(...args);
        String(instance); // the managed ToString
        created++;
      } catch (e) {
        const message = String((e as Error)?.message ?? e).split('\n')[0];
        const signature = `${g.name}(${required.map((p) => p.type.n.split('.').pop()).join(',')})`;
        if (BRIDGE_ERROR.test(message)) bridgeErrors.push(`${signature}: ${message.slice(0, 140)}`); else leanErrors.push(`${signature}: ${message.slice(0, 100)}`);
      }
    }
    for (const b of bridgeErrors) this.debug(`bridge ${b}`);
    for (const l of leanErrors) this.debug(`lean ${l}`);
    this.debug(`noGlobal ${noGlobal.join(' ')}`);
    this.debug(`end candidates=${candidates} created=${created} skipped=${skipped} bridgeErrors=${bridgeErrors.length} leanErrors=${leanErrors.length} noGlobal=${noGlobal.length}`);
  }
}
