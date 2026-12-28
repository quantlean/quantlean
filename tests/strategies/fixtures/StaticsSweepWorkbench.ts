// Reads every static property and field of every global type the API manifest lists (Market.USA, TimeZones.NewYork,
// Futures.Indices.SP500EMini, Currencies.USD, OptionPriceModels.QuantLib, TimeSpan.Zero, Color.Red, every enum member, ...):
// each must be reachable on the global and must not fail in the bridge. LEAN's own exceptions from a static getter are listed.
import manifest from '../../../api-manifest.json';

type Member = { name: string; static?: boolean; get?: boolean };
type ManifestType = { fullName: string; name: string; kind: string; props?: Member[]; fields?: Member[]; values?: Record<string, number> };
const m = manifest as { globals: { name: string; fullName: string }[]; types: ManifestType[] };
const byFullName = new Map(m.types.map((t) => [t.fullName, t]));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|Marshal|MemberResolver/i;

export class StaticsSweepWorkbench extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    const globals = globalThis as unknown as Record<string, Record<string, unknown> | undefined>;
    let types = 0, members = 0, ok = 0, undefinedValues = 0, enumMembers = 0;
    const missingGlobals: string[] = [];
    const bridgeErrors: string[] = [];
    const leanErrors: string[] = [];
    const undefinedList: string[] = [];
    for (const g of m.globals) {
      const t = byFullName.get(g.fullName);
      if (!t) continue;
      const statics = [...(t.props ?? []).filter((p) => p.static && p.get !== false), ...(t.fields ?? []).filter((f) => f.static)];
      const enumNames = t.kind === 'enum' && t.values ? Object.keys(t.values) : [];
      if (!statics.length && !enumNames.length) continue;
      const target = globals[g.name];
      if (target === undefined) { missingGlobals.push(g.name); continue; }
      types++;
      for (const name of enumNames) {
        enumMembers++;
        if (target[name] === undefined) undefinedList.push(`${g.name}.${name}`);
      }
      for (const s of statics) {
        members++;
        try {
          // static fields keep their C# names (TimeSpan.Zero); properties are camelCase, but the runtime answers both
          const value = s.name in target ? target[s.name] : target[s.name[0].toLowerCase() + s.name.slice(1)];
          if (value === undefined) { undefinedValues++; undefinedList.push(`${g.name}.${s.name}`); } else ok++;
        } catch (e) {
          const message = String((e as Error)?.message ?? e).split('\n')[0];
          if (BRIDGE_ERROR.test(message)) bridgeErrors.push(`${g.name}.${s.name}: ${message.slice(0, 120)}`); else leanErrors.push(`${g.name}.${s.name}: ${message.slice(0, 100)}`);
        }
      }
    }
    for (const b of bridgeErrors) this.debug(`bridge ${b}`);
    for (const l of leanErrors) this.debug(`lean ${l}`);
    this.debug(`missingGlobals ${missingGlobals.join(' ')}`);
    this.debug(`undefined ${undefinedList.slice(0, 40).join(' ')}${undefinedList.length > 40 ? ` ... ${undefinedList.length}` : ''}`);
    this.debug(`end types=${types} members=${members} ok=${ok} undefined=${undefinedValues} enumMembers=${enumMembers} bridgeErrors=${bridgeErrors.length} leanErrors=${leanErrors.length} missingGlobals=${missingGlobals.length}`);
  }
}
