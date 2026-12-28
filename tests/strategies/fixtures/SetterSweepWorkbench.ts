// Writes every writable property of primitive type (booleans, integers, decimals, spans, nullable decimals, enums) that the
// manifest lists on the algorithm settings, the universe settings and a security, then reads it back: the setter must bind,
// the value must convert and come back equal. Reference-typed properties (models, handlers) have their own workbenches.
import manifest from '../../../api-manifest.json';

type Member = { name: string; static?: boolean; set?: boolean; get?: boolean; type: { n: string; a?: { n: string }[] } };
type ManifestType = { fullName: string; name: string; kind: string; base?: { n: string }; props: Member[]; values?: Record<string, number> };
const types = (manifest as { types: ManifestType[] }).types;
const byFullName = new Map(types.map((t) => [t.fullName, t]));
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|Marshal|MemberResolver|read-only|readonly/i;

export class SetterSweepWorkbench extends QCAlgorithm {
  private lines: string[] = [];
  private bridgeErrors: string[] = [];
  private leanErrors: string[] = [];
  private totals = { written: 0, roundTrips: 0, mismatches: 0 };

  private valueFor(type: { n: string; a?: { n: string }[] }, current: unknown): { value: unknown; compare: (read: unknown) => boolean } | null {
    const n = type.n === 'System.Nullable`1' ? type.a![0].n : type.n;
    switch (n) {
      case 'System.Boolean': return { value: !current, compare: (r) => r === !current };
      case 'System.Int32': case 'System.Int64': return { value: 7, compare: (r) => r === 7 };
      case 'System.Decimal': case 'System.Double': return { value: 0.25, compare: (r) => r === 0.25 };
      case 'System.TimeSpan': return { value: TimeSpan.fromMinutes(90), compare: (r) => (r as TimeSpan).totalMinutes === 90 };
      case 'System.String': return { value: 'sweep', compare: (r) => r === 'sweep' };
    }
    const t = byFullName.get(n);
    if (t?.kind === 'enum' && t.values) {
      const names = Object.keys(t.values);
      const name = names[names.length - 1];
      const value = (globalThis as unknown as Record<string, Record<string, unknown>>)[t.name]?.[name];
      return value === undefined ? null : { value, compare: (r) => r === value };
    }
    return null;
  }

  private sweep(label: string, obj: object, fullName: string): void {
    let t: ManifestType | undefined = byFullName.get(fullName);
    const seen = new Set<string>();
    let written = 0, roundTrips = 0;
    while (t) {
      for (const p of t.props) {
        if (p.static || !p.set || seen.has(p.name)) continue;
        seen.add(p.name);
        const key = lowerFirst(p.name);
        if (!new RegExp(this.getParameter('only', '.')).test(`${label}.${key}`)) continue; // a bisection aid
        const target = obj as Record<string, unknown>;
        try {
          const current = target[key];
          const planned = this.valueFor(p.type, current);
          if (!planned) continue;
          target[key] = planned.value;
          written++;
          const read = target[key];
          if (planned.compare(read)) roundTrips++;
          else { this.totals.mismatches++; this.bridgeErrors.push(`${label}.${key}: wrote ${String(planned.value)} read ${String(read)}`); }
        } catch (e) {
          const message = String((e as Error)?.message ?? e).split('\n')[0];
          if (BRIDGE_ERROR.test(message)) this.bridgeErrors.push(`${label}.${key}: ${message.slice(0, 140)}`); else this.leanErrors.push(`${label}.${key}: ${message.slice(0, 100)}`);
        }
      }
      t = t.base ? byFullName.get(t.base.n) : undefined;
    }
    this.totals.written += written; this.totals.roundTrips += roundTrips;
    this.lines.push(`${label}: written=${written} roundTrips=${roundTrips}`);
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const spy = this.addEquity('SPY', Resolution.Minute);
    this.sweep('settings', this.settings, 'QuantConnect.AlgorithmSettings');
    this.sweep('universeSettings', this.universeSettings, 'QuantConnect.Data.UniverseSelection.UniverseSettings');
    this.sweep('security', spy, 'QuantConnect.Securities.Equity.Equity');
    this.sweep('symbolProperties', spy.symbolProperties, 'QuantConnect.Securities.SymbolProperties');
    this.sweep('defaultOrderProperties', this.defaultOrderProperties, 'QuantConnect.Orders.OrderProperties');
    const point = new IndicatorDataPoint(new Date(Date.UTC(2013, 9, 7)), 1);
    this.sweep('dataPoint', point, 'QuantConnect.Indicators.IndicatorDataPoint');
    const bar = new TradeBar();
    this.sweep('tradeBar', bar, 'QuantConnect.Data.Market.TradeBar');
    this.sweep('insight', Insight.price(spy.symbol, TimeSpan.fromDays(1), InsightDirection.Up), 'QuantConnect.Algorithm.Framework.Alphas.Insight');
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`sweep ${l}`);
    for (const b of this.bridgeErrors) this.debug(`bridge ${b}`);
    for (const l of this.leanErrors) this.debug(`lean ${l}`);
    this.debug(`end ${JSON.stringify(this.totals)}`);
  }
}
