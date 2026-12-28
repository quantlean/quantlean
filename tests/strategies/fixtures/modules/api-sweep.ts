// Reads every property and field, and calls every argument-less query method (get*/is*/has*/to*/can*) and every query taking
// one Symbol, that the API manifest lists for an object, walking the manifest's base-type chain; sorts what throws into LEAN's
// own exceptions and bridge failures (a member missing on the proxy, a failed conversion, a bad handle).
import manifest from '../../../../api-manifest.json';

type Member = { name: string; static?: boolean; get?: boolean; params?: unknown[]; indexParams?: unknown[] };
type ManifestType = { fullName: string; name: string; base?: { n: string }; props: Member[]; fields: Member[]; methods: (Member & { params: { type?: { n: string } }[] })[] };

const types = (manifest as { types: ManifestType[] }).types;
const byFullName = new Map(types.map((t) => [t.fullName, t]));
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|not iterable|Marshal|MemberResolver/i;

export class Sweeper {
  report: string[] = [];
  bridgeErrors: string[] = [];
  leanErrors: string[] = [];
  totals = { members: 0, ok: 0, leanErrors: 0, bridgeErrors: 0, objects: 0 };

  private readonly symbolArgument: unknown;

  constructor(symbolArgument: unknown) { this.symbolArgument = symbolArgument; } // no parameter properties: the fixtures compile under erasableSyntaxOnly

  private typeChain(obj: object, fullName?: string): ManifestType[] {
    const bare = (name: string) => name.replace(/[`<].*$/, ''); // RollingWindow`1 on the proxy, RollingWindow<T> or RollingWindow`1 in the manifest
    const candidates = fullName ? [byFullName.get(fullName)!] : types.filter((t) => bare(t.name) === bare(obj.constructor.name));
    if (!candidates.length || !candidates[0]) return [];
    // among same-named types take the one with most members (the public one, not a nested helper)
    let t: ManifestType | undefined = candidates.sort((a, b) => (b.props.length + b.methods.length) - (a.props.length + a.methods.length))[0];
    const chain: ManifestType[] = [];
    while (t) { chain.push(t); t = t.base ? byFullName.get(t.base.n) : undefined; }
    return chain;
  }

  sweep(label: string, obj: object | null | undefined, fullName?: string): void {
    if (obj == null) { this.report.push(`${label}: null`); return; }
    const chain = this.typeChain(obj, fullName);
    if (!chain.length) { this.report.push(`${label}: no manifest type for ${obj.constructor.name}`); return; }
    this.totals.objects++;
    let ok = 0, lean = 0, bridge = 0;
    const tally = (r: 'ok' | 'lean' | 'bridge') => { if (r === 'ok') ok++; else if (r === 'lean') lean++; else bridge++; };
    const seen = new Set<string>();
    for (const t of chain) {
      for (const m of [...t.props, ...t.fields]) {
        if (m.static || seen.has(m.name) || m.get === false || m.indexParams) continue; // indexers are get(key), not a property
        seen.add(m.name);
        this.read(label, obj, lowerFirst(m.name), tally);
      }
      for (const m of t.methods) {
        if (m.static || seen.has(m.name)) continue;
        const symbolQuery = m.params.length === 1 && m.params[0].type?.n === 'QuantConnect.Symbol' && !/^(On|Set|Remove|Liquidate|Add)/.test(m.name);
        if (!(m.params.length === 0 && /^(get|is|has|to|can)[A-Z]/.test(m.name)) && !symbolQuery) continue;
        seen.add(m.name);
        this.read(label, obj, lowerFirst(m.name), tally, true, symbolQuery ? [this.symbolArgument] : []);
      }
    }
    this.totals.members += ok + lean + bridge; this.totals.ok += ok; this.totals.leanErrors += lean; this.totals.bridgeErrors += bridge;
    this.report.push(`${label}(${chain[0].name}): ok=${ok} lean=${lean} bridge=${bridge}`);
  }

  private read(label: string, obj: object, name: string, tally: (r: 'ok' | 'lean' | 'bridge') => void, call = false, args: unknown[] = []): void {
    try {
      const value = (obj as Record<string, unknown>)[name];
      if (call) {
        if (typeof value !== 'function') throw new TypeError(`${name} is not a function`);
        (value as (...a: unknown[]) => unknown).apply(obj, args);
      } else if (value === undefined) {
        throw new TypeError(`${name} read as undefined`);
      }
      tally('ok');
    } catch (e) {
      const message = String((e as Error)?.message ?? e).split('\n')[0];
      const where = label.includes('(') ? label : `${label}.${name}`;
      if (BRIDGE_ERROR.test(message)) { this.bridgeErrors.push(`${where}: ${message.slice(0, 140)}`); tally('bridge'); } else { this.leanErrors.push(`${where}: ${message.slice(0, 100)}`); tally('lean'); }
    }
  }

  /**
   * Calls every query method of an object (one call per distinct required-parameter list) whose required parameters can be
   * made from a symbol, numbers, dates, spans, day-of-week and enum members; setters, removals and orders are left alone.
   */
  sweepMethods(label: string, obj: object | null | undefined, fullName: string, supply: (type: { n?: string; a?: { n?: string }[] }, name: string) => unknown): void {
    if (obj == null) { this.report.push(`${label}: null`); return; }
    const chain = this.typeChain(obj, fullName);
    const seen = new Set<string>();
    let ok = 0, lean = 0, bridge = 0, skipped = 0;
    const tally = (r: 'ok' | 'lean' | 'bridge') => { if (r === 'ok') ok++; else if (r === 'lean') lean++; else bridge++; };
    const short = (t: { n?: string; a?: { n?: string }[] }): string => (t.n ?? 'T').split('.').pop()! + (t.a ? `<${t.a.map((a) => short(a)).join(',')}>` : '');
    for (const t of chain) {
      for (const m of t.methods) {
        if (m.static || /^(Set|On|Add|Remove|Clear|Process|Apply|Copy|Update|Cancel|Liquidate|Merge|Try(Set|Invoke)|Dispose|Reset|Scan)/.test(m.name)) continue;
        const required = (m.params as { name: string; type: { n?: string; a?: { n?: string }[] }; optional?: boolean }[]).filter((p) => !p.optional);
        if (!required.length) continue; // the argument-less ones are the property sweep's
        const signature = `${m.name}(${required.map((p) => short(p.type)).join(',')})`;
        if (seen.has(signature)) continue;
        seen.add(signature);
        const args = required.map((p) => supply(p.type, p.name));
        if (args.some((a) => a === undefined)) { skipped++; continue; }
        this.read(`${label}.${signature}`, obj, lowerFirst(m.name), tally, true, args);
      }
    }
    this.totals.members += ok + lean + bridge; this.totals.ok += ok; this.totals.leanErrors += lean; this.totals.bridgeErrors += bridge;
    this.report.push(`${label}(${chain[0]?.name ?? '?'}) methods: ok=${ok} lean=${lean} bridge=${bridge} skipped=${skipped}`);
  }

  print(algorithm: QCAlgorithm): void {
    for (const r of this.report) algorithm.debug(`sweep ${r}`);
    for (const b of this.bridgeErrors) algorithm.debug(`bridge ${b}`);
    for (const l of this.leanErrors) algorithm.debug(`lean ${l}`);
    algorithm.debug(`end ${JSON.stringify(this.totals)}`);
  }
}
