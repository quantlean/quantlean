/**
 * Emits types/globals.d.ts from the API manifest.
 *
 * Layout:
 *   declare global {
 *     namespace Lean { <prelude>; <every LEAN type, flat, by short name>; function type(name): any }
 *     const QCAlgorithm: typeof Lean.QCAlgorithm; type QCAlgorithm = Lean.QCAlgorithm; ...   // the globals
 *   }
 * Members are camelCase (what the bridge resolves), types and enum members keep PascalCase.
 */

const NUMBERS = new Set(['System.Byte', 'System.SByte', 'System.Int16', 'System.UInt16', 'System.Int32', 'System.UInt32', 'System.Int64', 'System.UInt64', 'System.Single', 'System.Double', 'System.Decimal', 'System.IntPtr', 'System.UIntPtr', 'System.Half']);
const PRIMITIVES = { 'System.String': 'string', 'System.Char': 'string', 'System.Boolean': 'boolean', 'System.Void': 'void', 'System.Object': 'any', 'System.DateTime': 'Date', 'System.DateTimeOffset': 'Date', 'System.TimeSpan': 'TimeSpan', 'System.Type': 'ManagedType', 'System.Guid': 'string', 'System.Byte[]': 'Uint8Array' };
const ITERABLE_PARAMS = new Set(['System.Collections.Generic.IEnumerable`1', 'System.Collections.Generic.IList`1', 'System.Collections.Generic.List`1', 'System.Collections.Generic.ICollection`1', 'System.Collections.Generic.IReadOnlyList`1', 'System.Collections.Generic.IReadOnlyCollection`1', 'System.Collections.Generic.HashSet`1', 'System.Collections.Generic.ISet`1', 'System.Collections.Generic.IReadOnlySet`1', 'System.Collections.Generic.Queue`1', 'System.Collections.Generic.Stack`1', 'System.Collections.Generic.LinkedList`1', 'System.Collections.Concurrent.ConcurrentQueue`1', 'System.Collections.ObjectModel.ReadOnlyCollection`1']);
// returned collections that have a count (and contains) but no indexer: ManagedCollection<T>
const COLLECTION_RETURNS = new Set(['System.Collections.Generic.ICollection`1', 'System.Collections.Generic.IReadOnlyCollection`1', 'System.Collections.Generic.HashSet`1', 'System.Collections.Generic.ISet`1', 'System.Collections.Generic.IReadOnlySet`1']);
const LIST_RETURNS = new Set(['System.Collections.Generic.IList`1', 'System.Collections.Generic.List`1', 'System.Collections.Generic.IReadOnlyList`1', 'System.Collections.ObjectModel.ReadOnlyCollection`1']);
const DICTIONARIES = new Set(['System.Collections.Generic.Dictionary`2', 'System.Collections.Generic.IDictionary`2', 'System.Collections.Generic.IReadOnlyDictionary`2', 'System.Collections.Concurrent.ConcurrentDictionary`2', 'System.Collections.Generic.SortedDictionary`2', 'System.Collections.Immutable.ImmutableDictionary`2']);
// names that would shadow TypeScript/ES globals used by the prelude when declared inside namespace Lean
const RESERVED_TYPE_NAMES = new Set(['Arg', 'Symbol', 'Object', 'Date', 'Array', 'Iterable', 'Iterator', 'Promise', 'Function', 'Error', 'Map', 'Set', 'Number', 'String', 'Boolean', 'RegExp', 'JSON', 'Math', 'Record', 'Partial', 'Readonly', 'Pick', 'Omit', 'Exclude', 'Extract', 'NonNullable', 'Parameters', 'ReturnType', 'Uint8Array', 'Float64Array', 'Int32Array', 'TimeSpan', 'ManagedType', 'Enumerable', 'ManagedList', 'ManagedDictionary', 'KeyValuePair', 'ManagedEvent', 'DateTimeZone', 'Nullable']);
const TS_RESERVED = new Set(['break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'implements', 'interface', 'package', 'private', 'protected', 'public', 'await', 'arguments', 'eval']);

const PRELUDE = `
    /** What a parameter declared as a type parameter accepts: a Symbol-typed key also takes a ticker string or a Security */
    type Arg<T> = T extends QCSymbol ? QCSymbol | string | Security : T;
    /** A managed type passed as a value: a proxy class (TradeBar, SimpleMovingAverage, …) or an enum object */
    type ManagedType<T = unknown> = (abstract new (...args: any[]) => T) | { readonly prototype: T; readonly name: string } | { readonly name: string; readonly fullName: string; readonly [key: string]: unknown } | PrimitiveType<T>;
    /** a JavaScript constructor standing for a primitive managed type in a type argument: ticket.get(Boolean, field) is Get<bool>, Number is decimal, BigInt is long */
    type PrimitiveType<T> = T extends boolean ? BooleanConstructor : T extends number ? NumberConstructor : T extends string ? StringConstructor : T extends Date ? DateConstructor : T extends bigint ? BigIntConstructor : never;
    /** System.TimeSpan as exposed by the bridge (a managed struct proxy) */
    class TimeSpan {
      constructor(ticks: number);
      constructor(hours: number, minutes: number, seconds: number);
      constructor(days: number, hours: number, minutes: number, seconds: number, milliseconds?: number);
      static readonly Zero: TimeSpan;
      static readonly MaxValue: TimeSpan;
      static readonly MinValue: TimeSpan;
      static fromDays(value: number): TimeSpan;
      static fromHours(value: number): TimeSpan;
      static fromMinutes(value: number): TimeSpan;
      static fromSeconds(value: number): TimeSpan;
      static fromMilliseconds(value: number): TimeSpan;
      static fromTicks(value: number): TimeSpan;
      static parse(text: string): TimeSpan;
      readonly days: number;
      readonly hours: number;
      readonly minutes: number;
      readonly seconds: number;
      readonly milliseconds: number;
      readonly ticks: number;
      readonly totalDays: number;
      readonly totalHours: number;
      readonly totalMinutes: number;
      readonly totalSeconds: number;
      readonly totalMilliseconds: number;
      add(other: TimeSpan): TimeSpan;
      subtract(other: TimeSpan): TimeSpan;
      negate(): TimeSpan;
      duration(): TimeSpan;
      compareTo(other: TimeSpan): number;
      equals(other: unknown): boolean;
      toString(): string;
    }
    /** A managed IEnumerable<T>: iterate with for…of or materialize with toArray() */
    interface Enumerable<T> extends Iterable<T> {
      toArray(): T[];
    }
    /** A managed ICollection<T> / IReadOnlyCollection<T> / HashSet<T>: a count and membership, no indexer */
    interface ManagedCollection<T> extends Enumerable<T> {
      readonly count: number;
      readonly length: number;
      contains(item: T): boolean;
    }
    /** A managed List<T> / IList<T> */
    interface ManagedList<T> extends Enumerable<T> {
      readonly count: number;
      readonly length: number;
      get(index: number): T;
      set(index: number, value: T): void;
      add(item: T): void;
      contains(item: T): boolean;
      indexOf(item: T): number;
      remove(item: T): boolean;
      removeAt(index: number): void;
      clear(): void;
    }
    /** A managed Dictionary<K, V> / IDictionary<K, V> */
    interface ManagedDictionary<K, V> extends Enumerable<KeyValuePair<K, V>> {
      readonly count: number;
      readonly keys: Enumerable<K>;
      readonly values: Enumerable<V>;
      /** the value, or null for a missing key (dict.get); get(key, default) gives the default */
      get(key: K): V;
      get<D>(key: K, defaultValue: D): V | D;
      set(key: K, value: V): void;
      has(key: K): boolean;
      containsKey(key: K): boolean;
      tryGetValue(key: K): V | undefined;
      add(key: K, value: V): void;
      remove(key: K): boolean;
      clear(): void;
    }
    /** a dictionary entry; it also destructures like a Map entry, with the key and the value typed apart: for (const [symbol, bar] of data.bars) */
    type KeyValuePair<K, V> = readonly [K, V] & { readonly key: K; readonly value: V };
    /** A managed event: obj.someEvent.add(handler); remove(handler) takes the same function off again */
    interface ManagedEvent<F extends (...args: any[]) => any> {
      add(handler: F): void;
      subscribe(handler: F): void;
      remove(handler: F): boolean;
      unsubscribe(handler: F): boolean;
    }
    /** NodaTime.DateTimeZone (TimeZones.NewYork, …) */
    interface DateTimeZone {
      readonly id: string;
      toString(): string;
    }
    /** Returns the proxy class of any managed type by its full name, e.g. Lean.type('QuantConnect.Data.Market.TradeBar') */
    function type(fullName: string): any;
    /** The live bridge instance (handles, callbacks, type catalog) */
    const bridge: any;
`;

export function emitTypings(manifest, docs) {
  // a non-generic class that only closes its own generic form over object (RollingWindow : RollingWindow<object>, LEAN's
  // Python spelling) is declared generic here, so that `new RollingWindow<TradeBar>(5)` types its elements
  for (const t of manifest.types) {
    if (!t.typeParams && t.base?.n === `${t.fullName}\`1` && (t.base.a ?? []).every((a) => a.n === 'System.Object')) {
      t.typeParams = [{ name: 'T', default: 'any' }];
      t.base = { n: t.base.n, a: [{ gp: 'T' }] };
    }
  }
  const byFull = new Map(manifest.types.map((t) => [t.fullName, t]));
  const tsName = assignNames(manifest);
  // target full name → source refs of implicit conversions (string → Symbol, Security → Symbol, Indicator → number, …)
  const implicit = new Map();
  for (const t of manifest.types) {
    for (const c of t.conversions ?? []) {
      if (!c.to.n || c.to.a || c.to.arr) continue;
      if (!implicit.has(c.to.n)) implicit.set(c.to.n, []);
      implicit.get(c.to.n).push(c.from);
    }
  }
  const ctx = { byFull, tsName, docs, implicit };

  const out = [];
  out.push('// Generated by scripts/gen-api.mjs from LEAN ' + manifest.lean + '. Do not edit by hand.');
  out.push('// Members are camelCase; types and enum members keep their C# names. The managed Symbol is QCSymbol (Lean.Symbol at runtime).');
  out.push('export {};');
  out.push('declare global {');
  out.push('  namespace Lean {');
  out.push(PRELUDE.replace(/^\n/, ''));
  for (const t of manifest.types) {
    out.push(emitType(t, ctx));
  }
  if (manifest.leanNamespace.Symbol) out.push(`    /** The managed QuantConnect.Symbol class (also QCSymbol) */\n    const Symbol: typeof ${tsName.get(manifest.leanNamespace.Symbol)};`);
  out.push('  }');
  out.push('');
  // the helper types of the prelude at global scope too, so that a strategy can annotate a selector parameter or an override
  // (`(constituents: Enumerable<ETFConstituentUniverse>) => ...`, `onMarginCall(requests: ManagedList<SubmitOrderRequest>)`)
  out.push('  /** A managed IEnumerable<T> (see Lean.Enumerable) */\n  type Enumerable<T> = Lean.Enumerable<T>;');
  out.push('  type ManagedCollection<T> = Lean.ManagedCollection<T>;');
  out.push('  type ManagedList<T> = Lean.ManagedList<T>;');
  out.push('  type ManagedDictionary<K, V> = Lean.ManagedDictionary<K, V>;');
  out.push('  type KeyValuePair<K, V> = Lean.KeyValuePair<K, V>;');
  out.push('  type ManagedEvent<F extends (...args: any[]) => any> = Lean.ManagedEvent<F>;');
  out.push('  type ManagedType<T = unknown> = Lean.ManagedType<T>;');
  for (const g of manifest.globals) {
    const t = byFull.get(g.fullName);
    if (!t) {
      if (g.name === 'TimeSpan') out.push('  const TimeSpan: typeof Lean.TimeSpan;\n  type TimeSpan = Lean.TimeSpan;');
      else if (g.name === 'DateTime') out.push('  /** System.DateTime is a JS Date on this side: UTC fields hold the algorithm clock */\n  type DateTime = Date;');
      else if (g.name === 'DayOfWeek') out.push('  enum DayOfWeek { Sunday = 0, Monday = 1, Tuesday = 2, Wednesday = 3, Thursday = 4, Friday = 5, Saturday = 6 }');
      continue;
    }
    const local = tsName.get(t.fullName);
    const tp = typeParamList(t.typeParams, ctx, false);
    const tpArgs = t.typeParams ? '<' + t.typeParams.map((p) => p.name).join(', ') + '>' : '';
    if (t.kind === 'interface') {
      out.push(`  type ${g.name}${tp} = Lean.${local}${tpArgs};\n  const ${g.name}: Lean.ManagedType;`);
    } else if (t.kind === 'delegate') {
      out.push(`  type ${g.name}${tp} = Lean.${local}${tpArgs};`);
    } else {
      out.push(`  const ${g.name}: typeof Lean.${local};\n  type ${g.name}${tp} = Lean.${local}${tpArgs};`);
    }
  }
  out.push('}');
  return out.join('\n') + '\n';
}

function assignNames(manifest) {
  const names = new Map();
  const taken = new Set(RESERVED_TYPE_NAMES);
  const chosen = new Set(Object.values(manifest.leanNamespace));
  // 1) the names installGlobals picks, 2) everything else: short name when free, else namespace-qualified
  const ordered = [...manifest.types.filter((t) => chosen.has(t.fullName)), ...manifest.types.filter((t) => !chosen.has(t.fullName))];
  for (const t of ordered) {
    let name = t.name;
    if (t.declaringType) {
      // nested types: <declaring>_<name>, declared after their parent (assignNames runs in manifest order; parents sort first)
      const parent = names.get(t.declaringType) ?? t.declaringType.replace(/^.*\./, '').replace(/\+/g, '_');
      name = `${parent}_${t.name}`;
    }
    if (name === 'Symbol' && t.ns === 'QuantConnect') name = 'QCSymbol';
    if (taken.has(name)) name = t.ns.replace(/^QuantConnect\.?/, '').replace(/\./g, '') + t.name;
    if (taken.has(name)) name = name + '_' + (t.typeParams?.length ?? 0);
    let i = 2;
    while (taken.has(name)) name = `${name}${i++}`;
    taken.add(name);
    names.set(t.fullName, name);
  }
  return names;
}

// ---------------------------------------------------------------------------------------------------------------------
// type references

function ref(r, ctx, mode = 'return', tps = new Set()) {
  if (!r) return 'any';
  if (r.gp) return tps.has(r.gp) ? (mode === 'param' ? `Arg<${r.gp}>` : r.gp) : 'any';
  if (r.arr) {
    const inner = ref(r.arr, ctx, mode, tps);
    if (r.arr.n === 'System.Byte') return 'Uint8Array';
    return mode === 'param' ? `Iterable<${inner}>` : `${arrayElement(inner)}[]`; // 'virtual' returns stay arrays
  }
  const n = r.n;
  // a decimal parameter also takes an indicator: the bridge applies IndicatorBase's implicit conversion (plot(chart, series, rsi))
  if (n === 'System.Decimal' && mode === 'param') return 'number | IndicatorBase';
  if (NUMBERS.has(n)) return 'number';
  if (PRIMITIVES[n]) return PRIMITIVES[n];
  if (n === 'System.Nullable`1') return ref(r.a[0], ctx, mode, tps) + ' | null';
  if (n === 'System.Collections.Generic.KeyValuePair`2') return `KeyValuePair<${ref(r.a[0], ctx, 'return', tps)}, ${ref(r.a[1], ctx, 'return', tps)}>`;
  if (n.startsWith('System.Func`')) {
    const params = r.a.slice(0, -1).map((a, i) => `arg${i}: ${ref(a, ctx, 'return', tps)}`).join(', ');
    const last = r.a[r.a.length - 1];
    if (r.a.length === 2 && last.n && last.n === r.a[0].n && /FilterUniverse$/.test(last.n)) {
      // contract filter: like LEAN's Python SetFilter, the function may filter in place and return nothing, or return symbols
      const u = ref(last, ctx, 'param', tps);
      return `(arg0: ${u}) => ${u} | Iterable<QCSymbol> | null | void`;
    }
    return `(${params}) => ${ref(last, ctx, 'param', tps)}`;
  }
  if (n.startsWith('System.Action`') || n === 'System.Action') {
    const params = (r.a ?? []).map((a, i) => `arg${i}: ${ref(a, ctx, 'return', tps)}`).join(', ');
    return `(${params}) => void`;
  }
  if (n === 'System.Predicate`1') return `(arg0: ${ref(r.a[0], ctx, 'return', tps)}) => boolean`;
  if (n === 'System.Comparison`1') return `(a: ${ref(r.a[0], ctx, 'return', tps)}, b: ${ref(r.a[0], ctx, 'return', tps)}) => number`;
  if (n === 'System.EventHandler`1') return `(sender: any, e: ${ref(r.a[0], ctx, 'return', tps)}) => void`;
  if (n === 'System.EventHandler') return `(sender: any, e: any) => void`;
  if (n === 'System.Collections.Generic.IEnumerable`1' || ITERABLE_PARAMS.has(n)) {
    // a parameter's elements take what a parameter of that type takes: history(["SPY"], 14) → Iterable<QCSymbol | string | Security>
    const inner = ref(r.a[0], ctx, mode === 'param' ? 'param' : 'return', tps);
    // parameters and the results of overridable methods accept plain arrays too; results of other methods are managed collections
    if (mode === 'param' || mode === 'virtual') return `Iterable<${inner}>`;
    return LIST_RETURNS.has(n) ? `ManagedList<${inner}>` : COLLECTION_RETURNS.has(n) ? `ManagedCollection<${inner}>` : `Enumerable<${inner}>`;
  }
  if (n === 'System.Collections.IEnumerable') return mode === 'return' ? 'Enumerable<any>' : 'Iterable<any>';
  if (DICTIONARIES.has(n)) {
    const k = ref(r.a[0], ctx, 'return', tps);
    const v = ref(r.a[1], ctx, 'return', tps);
    // parameters and the results of overridable members accept a JS Map (and a plain object for string/number/enum keys): the bridge builds the Dictionary<K,V>
    if (mode === 'param' || mode === 'virtual') {
      const record = k === 'string' || k === 'number' || ctx.byFull.get(r.a[0]?.n)?.kind === 'enum' ? ` | Record<${k === 'string' ? 'string' : 'number'}, ${v}>` : '';
      return `ManagedDictionary<${k}, ${v}> | Map<${k}, ${v}>${record}`;
    }
    return `ManagedDictionary<${k}, ${v}>`;
  }
  if (n === 'NodaTime.DateTimeZone') return 'DateTimeZone';
  if (n.startsWith('System.ValueTuple`') || n.startsWith('System.Tuple`')) {
    return '{ ' + r.a.map((a, i) => `item${i + 1}: ${ref(a, ctx, 'return', tps)}`).join('; ') + ' }';
  }
  const t = ctx.byFull.get(n);
  if (!t) return 'any';
  const name = ctx.tsName.get(n);
  if (mode === 'param' && !t.typeParams && ctx.implicit.has(n)) {
    const sources = new Set([name]);
    for (const from of ctx.implicit.get(n)) {
      const s = ref(from, ctx, 'return', tps);
      if (s !== 'any' && !s.includes('=>')) sources.add(s);
    }
    return [...sources].join(' | ');
  }
  if (t.typeParams) {
    const args = (r.a ?? []).map((a) => ref(a, ctx, 'return', tps));
    while (args.length < t.typeParams.length) args.push('any');
    return `${name}<${args.join(', ')}>`;
  }
  return name;
}

function typeParamList(typeParams, ctx, withConstraints = true, outer = new Set()) {
  if (!typeParams || typeParams.length === 0) return '';
  const names = new Set([...outer, ...typeParams.map((p) => p.name)]);
  return '<' + typeParams.map((p) => {
    if (!withConstraints || !p.constraints || p.constraints.length === 0) return p.default ? `${p.name} = ${p.default}` : p.name;
    const c = p.constraints.map((x) => ref(x, ctx, 'return', names)).filter((x) => x !== 'any');
    return c.length ? `${p.name} extends ${c.join(' & ')}` : p.name;
  }).join(', ') + '>';
}

// ---------------------------------------------------------------------------------------------------------------------
// members

const camel = (name) => {
  if (!name) return name;
  if (/^[A-Z0-9]+$/.test(name)) return name.toLowerCase();
  // leading acronym: OHLCBar → ohlcBar, EMAValue → emaValue, IPAddress → ipAddress
  const m = /^([A-Z]+)([A-Z][a-z0-9])/.exec(name);
  if (m) return m[1].toLowerCase() + name.slice(m[1].length);
  return name[0].toLowerCase() + name.slice(1);
};
const paramName = (name) => (TS_RESERVED.has(name) ? name + '_' : name);

function jsdoc(indent, docId, ctx, extra = {}) {
  const d = ctx.docs.get(docId);
  const lines = [];
  if (d?.summary) lines.push(...d.summary.split('\n'));
  if (d?.remarks) lines.push(...d.remarks.split('\n'));
  if (extra.params) {
    for (const p of extra.params) {
      const text = d?.params?.[p.name];
      if (text) lines.push(`@param ${paramName(p.name)} ${text.replace(/\n/g, ' ')}`);
    }
  }
  if (d?.returns && extra.returns !== false) lines.push(`@returns ${d.returns.replace(/\n/g, ' ')}`);
  if (extra.deprecated !== undefined) lines.push(`@deprecated ${extra.deprecated}`.trim());
  if (lines.length === 0) return '';
  return `${indent}/**\n${lines.map((l) => `${indent} * ${l}`).join('\n')}\n${indent} */\n`;
}

function params(list, ctx, tps) {
  const parts = [];
  let optionalSeen = false;
  for (const p of list) {
    const type = ref(p.type, ctx, 'param', tps);
    if (p.params) {
      const element = p.type.arr ? ref(p.type.arr, ctx, 'return', tps) : 'any';
      parts.push(`...${paramName(p.name)}: ${arrayElement(element)}[]`);
      continue;
    }
    const optional = p.optional || optionalSeen;
    optionalSeen = optional;
    if (p.out) { parts.push(`${paramName(p.name)}: ${type} | null`); continue; } // placeholder for an out parameter
    // an optional parameter also takes null: a C# default of null, Python's None, and the bridge reads null and undefined alike
    // a function type must be parenthesised before "| null", or the null reads as part of the callback's return type
    const nullable = optional && !/\| null$/.test(type) ? `${/=>/.test(type) ? `(${type})` : type} | null` : type;
    parts.push(`${paramName(p.name)}${optional ? '?' : ''}: ${nullable}`);
  }
  return parts.join(', ');
}

function emitType(t, ctx) {
  const indent = '    ';
  const name = ctx.tsName.get(t.fullName);
  const head = jsdoc(indent, t.doc, ctx, t.obsolete !== undefined ? { deprecated: t.obsolete } : {});
  if (t.kind === 'enum') {
    const values = Object.entries(t.values).map(([k, v]) => `${indent}  ${k} = ${v},`).join('\n');
    return `${head}${indent}enum ${name} {\n${values}\n${indent}}`;
  }
  if (t.kind === 'delegate') {
    const tps = new Set((t.typeParams ?? []).map((p) => p.name));
    return `${head}${indent}type ${name}${typeParamList(t.typeParams, ctx, false)} = (${params(t.params, ctx, tps)}) => ${ref(t.returns, ctx, 'param', tps)};`;
  }
  const tps = new Set((t.typeParams ?? []).map((p) => p.name));
  const body = [];
  const seen = new Map(); // camel name → kind, to avoid property/method duplicates after renaming
  const isInterface = t.kind === 'interface';

  const ancestors = ancestorsOf(t, ctx);
  const emitProp = (p, isStatic) => {
    const n = isStatic && p.get && !p.set ? p.name : camel(p.name); // Field.Close, Currencies.USD
    if (seen.has(n)) return;
    seen.set(n, 'prop');
    const type = ref(p.type, ctx, 'return', isStatic ? new Set() : tps);
    // a `new` property with another type is not assignable to the base one in TypeScript: keep the inherited declaration
    const inherited = inheritedProperty(ancestors, p.name);
    if (inherited && ref(inherited.type, ctx, 'return', new Set()) !== type) return;
    const doc = jsdoc(indent + '  ', p.doc, ctx, p.obsolete !== undefined ? { deprecated: p.obsolete } : {});
    const readonly = p.get && !p.set ? 'readonly ' : '';
    const modifiers = `${p.protected && !isInterface ? 'protected ' : ''}${isStatic ? 'static ' : ''}`;
    // an abstract property (IndicatorBase.IsReady) is declared as an accessor, and so is every override of it down the hierarchy
    // (TypeScript refuses a property over an accessor and the reverse): a JS subclass implements it with `get isReady()`
    if (!isStatic && !isInterface && (p.abstract || (inherited && inheritedAbstract(ancestors, p.name)))) {
      if (p.get) body.push(`${doc}${indent}  ${modifiers}get ${n}(): ${type};`);
      if (p.set) body.push(`${p.get ? '' : doc}${indent}  ${modifiers}set ${n}(value: ${type});`);
      return;
    }
    body.push(`${doc}${indent}  ${modifiers}${readonly}${n}: ${type};`);
  };

  for (const p of t.props ?? []) {
    if (p.indexParams) {
      // every indexer overload (this[Symbol], this[string]) becomes a get/set overload
      const key = params(p.indexParams, ctx, tps);
      const value = ref(p.type, ctx, 'return', tps);
      // get(key) is dict.get at runtime: null for a missing key, or the default given as the second argument
      if (p.get && !seen.has('get:' + key)) { seen.set('get', 'method'); seen.set('get:' + key, 'method'); body.push(`${indent}  get(${key}): ${value};`); body.push(`${indent}  get<D>(${key}, defaultValue: D): ${value} | D;`); }
      if (p.set && !seen.has('set:' + key)) { seen.set('set', 'method'); seen.set('set:' + key, 'method'); body.push(`${indent}  set(${key}, value: ${value}): void;`); }
      continue;
    }
    emitProp(p, !!p.static && !isInterface);
  }
  for (const f of t.fields ?? []) {
    const n = f.static && f.readonly ? f.name : camel(f.name); // constants keep their C# names: Market.USA, TimeZones.NewYork
    if (seen.has(n)) continue;
    seen.set(n, 'field');
    const doc = jsdoc(indent + '  ', f.doc, ctx, f.obsolete !== undefined ? { deprecated: f.obsolete } : {});
    const type = ref(f.type, ctx, 'return', f.static ? new Set() : tps);
    body.push(`${doc}${indent}  ${f.protected && !isInterface ? 'protected ' : ''}${f.static && !isInterface ? 'static ' : ''}${f.readonly ? 'readonly ' : ''}${n}: ${type};`);
  }
  for (const e of t.events ?? []) {
    const n = camel(e.name);
    if (seen.has(n)) continue;
    seen.set(n, 'event');
    const doc = jsdoc(indent + '  ', e.doc, ctx);
    body.push(`${doc}${indent}  ${e.static && !isInterface ? 'static ' : ''}readonly ${n}: ManagedEvent<${ref(e.type, ctx, 'return', tps)}>;`);
  }
  // group overloads by camel name
  const groups = new Map();
  for (const m of t.methods ?? []) {
    const n = camel(m.name);
    if (seen.has(n) && seen.get(n) !== 'method') continue;
    seen.set(n, 'method');
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(m);
  }
  for (const [n, overloads] of groups) {
    // C# hides or extends base overloads freely; TypeScript needs the derived member to accept everything the base does
    const signatures = new Set(overloads.map(signatureKey));
    for (const a of ancestors) {
      for (const m of a.methods ?? []) {
        if (camel(m.name) !== n || !!m.static !== !!overloads[0].static) continue;
        const key = signatureKey(m);
        if (signatures.has(key)) continue;
        signatures.add(key);
        overloads.push(m);
      }
    }
    // A JS subclass overrides a virtual overload by defining the method once (`update(input: IBaseData)`), which in TypeScript must
    // be assignable to *every* overload of the group. Non-virtual overloads (`update(time: Date, value: number)`) are therefore
    // widened position by position with the virtual signatures, and padded with the virtual parameters they lack as optional ones.
    // "virtual" is a property of the method group across the hierarchy: JsIndicator seals Update(IBaseData), yet a JS subclass
    // still implements update(input) as its hook, so an overload counts as virtual when it is virtual in the type or any ancestor
    const virtualKeys = new Set();
    for (const a of [t, ...ancestors]) {
      for (const m of a.methods ?? []) if (m.virtual && !m.static && camel(m.name) === n) virtualKeys.add(signatureKey(m));
    }
    const virtuals = isInterface ? [] : overloads.filter((m) => !m.static && !(m.typeParams?.length) && (m.virtual || virtualKeys.has(signatureKey(m))));
    const emitted = new Set();
    // With an `any` argument TypeScript takes the first overload that fits, so put the overloads with fewer collection parameters
    // first: `history(Tick, symbol: any, span)` must resolve to the single-symbol overload (Enumerable<Tick>), not to
    // `symbols: Iterable<QCSymbol>` (Enumerable<DataDictionary<Tick>>). Stable sort: the manifest order is kept otherwise.
    const collections = (m) => m.params.filter((p) => { const n = p.type?.n ?? ''; return !!p.type?.arr || /Enumerable|List|Collection|Dictionary/.test(n); }).length;
    overloads.sort((a, b) => collections(a) - collections(b));
    for (const m of overloads) {
      const mtps = new Set([...(m.static ? [] : tps), ...(m.typeParams ?? []).map((p) => p.name)]);
      const mapped = params(m.params, ctx, mtps) + '|' + (m.typeParams?.length ?? 0);
      if (emitted.has(mapped)) continue; // int/decimal/double overloads collapse to number
      emitted.add(mapped);
      const doc = jsdoc(indent + '  ', m.doc, ctx, { params: m.params, deprecated: m.obsolete });
      let ret = ref(m.returns, ctx, m.virtual || isInterface ? 'virtual' : 'return', mtps);
      const outs = m.params.filter((p) => p.out || p.ref);
      if (outs.length > 0) {
        // C# out/ref parameters: the call (and an override) returns [result, out1, ...] like a Python tuple; an out parameter itself is a
        // placeholder, a ref parameter takes the value (aggregateBar(workingBar, data) returns [workingBar])
        ret = '[' + [...(ret === 'void' ? [] : [ret]), ...outs.map((p) => ref(p.type, ctx, 'return', mtps) + (p.out ? ' | null' : ''))].join(', ') + ']';
      }
      const stat = (m.protected && !isInterface ? 'protected ' : '') + (m.static && !isInterface ? 'static ' : '');
      if (m.typeParams && m.typeParams.length > 0) {
        // explicit type arguments first (history(TradeBar, symbol, 10)), then inferred (consolidate(symbol, span, handler))
        const tpl = typeParamList(m.typeParams, ctx, true, tps);
        const typeArgs = m.typeParams.map((p) => `${camel(p.name)}Type: ManagedType<${p.name}>`).join(', ');
        const rest = params(m.params, ctx, mtps);
        body.push(`${doc}${indent}  ${stat}${n}${tpl}(${typeArgs}${rest ? ', ' + rest : ''}): ${ret};`);
        // the inferred form only when every type parameter occurs in a parameter type: History<T>(IEnumerable<Symbol>, DateTime, DateTime)
        // cannot be inferred by the runtime either, and in TypeScript it would shadow the non-generic History(symbols, start, end): Enumerable<Slice>
        const paramsJson = JSON.stringify(m.params);
        if (m.typeParams.every((p) => paramsJson.includes(`"gp":"${p.name}"`))) body.push(`${indent}  ${stat}${n}${tpl}(${rest}): ${ret};`);
      } else if (!m.static && virtuals.length > 0 && !virtuals.includes(m)) {
        body.push(`${doc}${indent}  ${stat}${n}(${widenedParams(m, virtuals, ctx, mtps)}): ${ret};`);
      } else {
        body.push(`${doc}${indent}  ${stat}${n}(${params(m.params, ctx, mtps)}): ${ret};`);
      }
    }
  }
  if (!isInterface) {
    for (const n of t.nested ?? []) {
      const nestedName = ctx.tsName.get(n.n);
      if (nestedName && !seen.has(n.name)) { seen.set(n.name, 'type'); body.push(`${indent}  static readonly ${n.name}: typeof ${nestedName};`); }
    }
    // a protected constructor (every constructor of an abstract class) is reachable through super(...) from a JS subclass only;
    // TypeScript gives all overloads of a constructor one accessibility, so a class with public constructors lists only those
    const ctors = (t.ctors ?? []).some((c) => !c.protected) ? (t.ctors ?? []).filter((c) => !c.protected) : (t.ctors ?? []);
    for (const c of ctors) {
      const doc = jsdoc(indent + '  ', c.doc, ctx, { params: c.params, returns: false });
      body.push(`${doc}${indent}  ${c.protected ? 'protected ' : ''}constructor(${params(c.params, ctx, tps)});`);
    }
  }

  if (t.dynamic && !isInterface) body.push(`${indent}  /** DynamicObject: custom properties by name (security.feeFactor = 0.00002) */\n${indent}  [key: string]: any;`);
  const tpl = typeParamList(t.typeParams, ctx, true);
  const enumerable = enumerableElement(t, ctx, tps);
  if (isInterface) {
    const bases = (t.interfaces ?? []).map((i) => ref(i, ctx, 'return', tps)).filter((x) => x !== 'any');
    if (enumerable) bases.push(`Iterable<${enumerable}>`), body.push(`${indent}  toArray(): ${enumerable}[];`);
    const ext = bases.length ? ` extends ${[...new Set(bases)].join(', ')}` : '';
    return `${head}${indent}interface ${name}${tpl}${ext} {\n${body.join('\n')}\n${indent}}`;
  }
  let base = t.base ? ref(t.base, ctx, 'return', tps) : '';
  const merged = [];
  if (/^(ManagedList|ManagedCollection|ManagedDictionary|Enumerable|KeyValuePair)</.test(base)) {
    merged.push(base);
    base = '';
  }
  const ext = base && base !== 'any' ? ` extends ${base}` : '';
  const abstract = t.abstract || t.static ? 'abstract ' : '';
  let text = `${head}${indent}${abstract}class ${name}${tpl}${ext} {\n${body.join('\n')}\n${indent}}`;
  if (enumerable && !merged.length) merged.push(`Iterable<${enumerable}>`);
  if (merged.length) {
    const extra = enumerable && !merged.some((m) => m.startsWith('Managed') || m.startsWith('Enumerable')) ? ` toArray(): ${enumerable}[];` : '';
    text += `\n${indent}interface ${name}${typeParamList(t.typeParams, ctx, false)} extends ${merged.join(', ')} {${extra} }`;
  }
  return text;
}

function enumerableElement(t, ctx, tps) {
  for (const i of t.interfaces ?? []) {
    if (i.n === 'System.Collections.Generic.IEnumerable`1') return ref(i.a[0], ctx, 'return', tps);
  }
  // walk the base chain
  let b = t.base ? ctx.byFull.get(t.base.n) : null;
  while (b) {
    for (const i of b.interfaces ?? []) {
      if (i.n === 'System.Collections.Generic.IEnumerable`1') return ref(i.a[0], ctx, 'return', new Set());
    }
    b = b.base ? ctx.byFull.get(b.base.n) : null;
  }
  return null;
}

function ancestorsOf(t, ctx) {
  const result = [];
  const visit = (x) => {
    if (!x || result.includes(x)) return;
    result.push(x);
    if (x.base) visit(ctx.byFull.get(x.base.n));
    if (x.kind === 'interface') for (const i of x.interfaces ?? []) visit(ctx.byFull.get(i.n));
  };
  if (t.base) visit(ctx.byFull.get(t.base.n));
  if (t.kind === 'interface') for (const i of t.interfaces ?? []) visit(ctx.byFull.get(i.n));
  return result;
}

/** whether the property is abstract in any ancestor (the declaration the accessor form must follow) */
function inheritedAbstract(ancestors, name) {
  return ancestors.some((a) => (a.props ?? []).some((x) => x.name === name && !x.indexParams && x.abstract));
}

function inheritedProperty(ancestors, name) {
  for (const a of ancestors) {
    const p = (a.props ?? []).find((x) => x.name === name && !x.indexParams) ?? (a.fields ?? []).find((x) => x.name === name);
    if (p) return p;
  }
  return null;
}

/**
 * Parameters of a non-virtual overload, widened so that an implementation of any virtual overload of the same group is
 * assignable to it: each position becomes the union with the virtual parameters at that position, extra virtual parameters
 * are appended as optional, and nothing after the overload's own last required parameter stays required.
 */
function widenedParams(m, virtuals, ctx, tps) {
  const own = m.params.map((p) => ({ name: p.name, types: [ref(p.type, ctx, 'param', tps)], optional: !!p.optional, rest: !!p.params }));
  if (own.some((p) => p.rest)) return params(m.params, ctx, tps); // params arrays: leave as is
  const longest = Math.max(...virtuals.map((v) => v.params.length));
  for (let i = 0; i < longest; i++) {
    const vtypes = virtuals.filter((v) => i < v.params.length).map((v) => ref(v.params[i].type, ctx, 'param', tps));
    if (i < own.length) own[i].types.push(...vtypes);
    else own.push({ name: `arg${i}`, types: vtypes, optional: true, rest: false });
  }
  return own.map((p) => `${paramName(p.name)}${p.optional ? '?' : ''}: ${[...new Set(p.types)].join(' | ')}`).join(', ');
}

function signatureKey(m) {
  return (m.typeParams?.length ?? 0) + ':' + m.params.map((p) => JSON.stringify(p.type) + (p.params ? '...' : '')).join(',');
}

const arrayElement = (type) => (/=>|\|/.test(type) ? `(${type})` : type);
