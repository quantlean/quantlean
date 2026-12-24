/**
 * Runtime helpers for TypeScript ports of the Python regression algorithms (used by scripts/py2ts.py output and by
 * hand written ports). They mirror Python built-ins over JS values *and* bridge proxies of managed collections.
 */

type AnyRec = Record<string, unknown>;
const isManaged = (x: unknown): x is AnyRec => typeof x === 'object' && x !== null && typeof (x as AnyRec).toArray === 'function';
/** the bridge's type info of a managed proxy (isEnumerable, isDictionary, …) */
function managedTypeInfo(x: AnyRec): { isEnumerable?: boolean; isDictionary?: boolean } | undefined {
  const bridge = (globalThis as any).Lean?.bridge;
  return bridge ? bridge.typeInfo(x[bridge.TYPE_ID]) : undefined;
}

/** len(x): arrays/strings → length, Map/Set → size, managed collections → count (or enumerated length) */
export function len(x: unknown): number {
  if (x == null) return 0;
  if (Array.isArray(x) || typeof x === 'string') return x.length;
  if (x instanceof Map || x instanceof Set) return x.size;
  if (ArrayBuffer.isView(x)) return (x as unknown as ArrayLike<number>).length;
  const o = x as AnyRec;
  if (typeof o.count === 'number') return o.count;
  if (typeof o.length === 'number') return o.length;
  if (isManaged(o)) return (o.toArray as () => unknown[])().length;
  if (Object.isFrozen(o) && typeof o[Symbol.iterator] !== 'function') return enumValues(o).length; // enum object
  if (typeof o === 'object') return Object.keys(o).length;
  throw new TypeError(`len(): unsupported value ${String(x)}`);
}

/** list(x) / materialize any iterable (managed enumerables included) */
export function list<T = any>(x?: Iterable<T> | ArrayLike<T> | object | null | undefined): T[] {
  if (x == null) return [];
  if (Array.isArray(x)) return x.slice();
  if (x instanceof Map) return [...x.keys()] as T[]; // Python: list(dict) → keys
  if (isManaged(x)) return (x.toArray as () => T[])();
  if (typeof (x as Iterable<T>)[Symbol.iterator] === 'function') return Array.from(x as Iterable<T>);
  if (typeof (x as ArrayLike<T>).length !== 'number' && Object.isFrozen(x)) return enumValues(x) as unknown as T[]; // enum object
  return Array.from(x as ArrayLike<T>);
}

/** `item in container` */
export function contains(container: unknown, item: unknown): boolean {
  if (container == null) return false;
  if (typeof container === 'string') return container.includes(String(item));
  if (Array.isArray(container)) return container.some((v) => eq(v, item));
  if (container instanceof Map || container instanceof Set) {
    if (container.has(item)) return true;
    // Dates and managed proxies are values in Python (datetime, Symbol): compare by equality, not identity
    if (item instanceof Date || isManaged(item)) for (const k of container.keys()) if (eq(k, item)) return true;
    return false;
  }
  const o = container as AnyRec;
  if (typeof o.has === 'function') return (o.has as (k: unknown) => boolean)(item);
  if (typeof o.containsKey === 'function') return (o.containsKey as (k: unknown) => boolean)(item);
  if (typeof o.contains === 'function') return (o.contains as (k: unknown) => boolean)(item);
  if (isManaged(o)) return (o.toArray as () => unknown[])().some((v) => eq(v, item));
  return typeof item === 'string' && item in o;
}

/** Python `==` between values that may be managed proxies (Symbol, DateTime → Date, ...) */
export function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (typeof (a as AnyRec).equals === 'function') return ((a as AnyRec).equals as (o: unknown) => boolean)(b);
  if (typeof (b as AnyRec).equals === 'function') return ((b as AnyRec).equals as (o: unknown) => boolean)(a);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => eq(v, b[i])); // tuples
  if (typeof a === 'object' && typeof b === 'object' && typeof (a as AnyRec).toString === 'function') return String(a) === String(b);
  return false;
}

/** itertools.groupby(iterable, key): consecutive runs of equal keys, as [key, items[]] pairs */
export function groupby<T>(iterable: Iterable<T>, key?: ((v: T) => unknown) | null): [any, T[]][] {
  const out: [any, T[]][] = [];
  for (const item of iter(iterable)) {
    const k = key ? key(item) : item;
    const last = out[out.length - 1];
    if (last && eq(last[0], k)) last[1].push(item);
    else out.push([k, [item]]);
  }
  return out;
}

/** history(..., flatten=True): one row per data point (BaseDataCollection.data, DataDictionary values), as the flattened pandas frame */
export function flatten(history: Iterable<unknown>): any[] {
  const out: any[] = [];
  for (const step of iter(history)) {
    const s = step as AnyRec;
    if (s != null && typeof s === 'object' && s.data != null && typeof (s.data as any)[Symbol.iterator] === "function") {
      for (const point of s.data as Iterable<unknown>) out.push(point);
    } else if (isManaged(s) && s.values != null && s.keys != null) {
      for (const value of iter(s.values as Iterable<unknown>)) out.push(value);
    } else {
      out.push(step);
    }
  }
  return out;
}

/** the key a Map holds for `key`: Dates and managed proxies (Symbol) are values in Python dicts, so an equal key counts */
function mapKey<K>(m: Map<K, unknown>, key: K): K {
  if (m.has(key) || !(key instanceof Date || isManaged(key))) return key;
  for (const k of m.keys()) if (eq(k, key)) return k;
  return key;
}

/** str.splitlines() */
export function splitlines(s: string): string[] {
  const lines = String(s).split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** container[key] */
export function getItem(container: unknown, key: unknown): any {
  if (container == null) throw new TypeError(`cannot index ${String(container)}`);
  if (Array.isArray(container) || typeof container === 'string' || ArrayBuffer.isView(container)) {
    const arr = container as unknown as ArrayLike<unknown>;
    const i = typeof key === 'number' ? (key < 0 ? arr.length + key : key) : Number(key);
    if (i < 0 || i >= arr.length) throw new RangeError(`index ${String(key)} out of range (len ${arr.length})`);
    return arr[i];
  }
  if (container instanceof Map) {
    const k = mapKey(container, key);
    if (!container.has(k)) throw new Error(`KeyError: ${String(key)}`);
    return container.get(k);
  }
  const o = container as AnyRec;
  const dyn = dynamicOf(o);
  if (dyn && typeof key === 'string') {
    // Security["fee_factor"]: the indexer reads the DynamicObject storage, whatever spelling the property was stored under
    if (dyn.has(key)) return dyn.get(key);
    throw new Error(`KeyError: ${key}`);
  }
  if (typeof o.get === 'function') return (o.get as (k: unknown) => unknown)(key);
  return o[String(key)];
}

const DYNAMIC: unique symbol = Symbol.for('quantlean.dynamic') as any;
type DynamicStore = { has(name: string): boolean; get(name: string): unknown; set(name: string, value: unknown): void };
/** the DynamicObject property store of a managed proxy (Security), undefined for other values */
function dynamicOf(o: unknown): DynamicStore | undefined {
  return isManaged(o) ? ((o as unknown as { [DYNAMIC]?: DynamicStore })[DYNAMIC]) : undefined;
}

/** container[key] = value */
export function setItem(container: unknown, key: unknown, value: unknown): void {
  if (Array.isArray(container)) {
    const i = typeof key === 'number' && key < 0 ? container.length + key : (key as number);
    container[i] = value;
    return;
  }
  if (container instanceof Map) { container.set(mapKey(container, key), value); return; }
  const o = container as AnyRec;
  const dyn = dynamicOf(o);
  if (dyn && typeof key === 'string') { dyn.set(key, value); return; }
  if (typeof o.set === 'function') { (o.set as (k: unknown, v: unknown) => void)(key, value); return; }
  o[String(key)] = value;
}

/** del container[key] */
export function delItem(container: unknown, key: unknown): void {
  if (Array.isArray(container)) { container.splice(typeof key === 'number' && key < 0 ? container.length + key : (key as number), 1); return; }
  if (container instanceof Map) { container.delete(mapKey(container, key)); return; }
  if (container instanceof Set) { container.delete(key); return; }
  const o = container as AnyRec;
  if (typeof o.remove === 'function') { (o.remove as (k: unknown) => void)(key); return; }
  delete o[String(key)];
}

/** x[-1] style access on sequences */
export function at<T = any>(seq: ArrayLike<T> | Iterable<T> | null | undefined, index: number): T {
  const arr = Array.isArray(seq) || typeof seq === 'string' ? (seq as ArrayLike<T>) : list(seq as Iterable<T>);
  return getItem(arr, index) as T;
}

/** x[a:b:step] */
export function slice<T>(seq: Iterable<T> | ArrayLike<T> | string, start?: number | null, stop?: number | null, step?: number | null): any {
  const arr: any = typeof seq === 'string' ? seq : list(seq as Iterable<T>);
  if (step == null || step === 1) return arr.slice(start ?? undefined, stop ?? undefined);
  const n = arr.length;
  const out: T[] = [];
  const norm = (v: number | null | undefined, dflt: number) => (v == null ? dflt : v < 0 ? Math.max(n + v, step! > 0 ? 0 : -1) : Math.min(v, step! > 0 ? n : n - 1));
  if (step > 0) for (let i = norm(start, 0); i < norm(stop, n); i += step) out.push(arr[i]);
  else for (let i = norm(start, n - 1); i > norm(stop, -1); i += step) out.push(arr[i]);
  return typeof seq === 'string' ? out.join('') : out;
}

export function range(a: number, b?: number, step = 1): number[] {
  const [start, stop] = b === undefined ? [0, a] : [a, b];
  const out: number[] = [];
  if (step > 0) for (let i = start; i < stop; i += step) out.push(i);
  else for (let i = start; i > stop; i += step) out.push(i);
  return out;
}

export function enumerate<T = any>(x: Iterable<T> | ArrayLike<T> | object, start = 0): [number, T][] {
  return list<T>(x).map((v, i) => [i + start, v]);
}

export function zip<A = any, B = any>(a: Iterable<A> | ArrayLike<A> | object, b: Iterable<B> | ArrayLike<B> | object): [A, B][];
export function zip<A = any, B = any, C = any>(a: Iterable<A> | ArrayLike<A> | object, b: Iterable<B> | ArrayLike<B> | object, c: Iterable<C> | ArrayLike<C> | object): [A, B, C][];
export function zip(...xs: (Iterable<unknown> | ArrayLike<unknown> | object)[]): unknown[][];
export function zip(...xs: (Iterable<unknown> | ArrayLike<unknown> | object)[]): unknown[][] {
  const arrays = xs.map((x) => list(x));
  const n = Math.min(...arrays.map((a) => a.length));
  return range(n).map((i) => arrays.map((a) => a[i]));
}
/** set.update(iterable) / dict.update(mapping) */
export function update(target: Set<any> | Map<any, any>, source: unknown): void {
  if (target instanceof Set) { for (const v of iter(source as Iterable<unknown>)) target.add(v); return; }
  if (source instanceof Map) { for (const [k, v] of source) target.set(k, v); return; }
  if (Array.isArray(source)) { for (const [k, v] of source as [unknown, unknown][]) target.set(k, v); return; }
  for (const [k, v] of Object.entries(source as AnyRec)) target.set(k, v);
}
export function pathJoin(...parts: string[]): string { return parts.join('/').replace(/\/+/g, '/'); }
export function b64encode(x: string | Uint8Array): string { return Buffer.from(x as any).toString('base64'); }
export function b64decode(x: string): Buffer { return Buffer.from(x, 'base64'); }
/** bytes.decode(): Buffers to string, strings as is */
export function decode(x: unknown): string { return typeof x === 'string' ? x : Buffer.from(x as Uint8Array).toString('utf-8'); }

export function sum(x: Iterable<unknown>, start = 0): number {
  let s = start;
  for (const v of list(x)) s += Number(v);
  return s;
}
export function min(...args: unknown[]): any {
  const items = args.length === 1 ? list(args[0] as Iterable<unknown>) : args;
  return items.reduce((m, v) => (lt(v, m) ? v : m));
}
export function max(...args: unknown[]): any {
  const items = args.length === 1 ? list(args[0] as Iterable<unknown>) : args;
  return items.reduce((m, v) => (lt(m, v) ? v : m));
}
/** min/max/sorted with key= */
export function minBy<T>(x: Iterable<T>, key: (v: T) => unknown): T {
  return list(x).reduce((m, v) => (lt(key(v), key(m)) ? v : m));
}
export function maxBy<T>(x: Iterable<T>, key: (v: T) => unknown): T {
  return list(x).reduce((m, v) => (lt(key(m), key(v)) ? v : m));
}
export function sorted<T>(x: Iterable<T>, key?: ((v: T) => unknown) | null, reverse = false): T[] {
  const arr = list(x);
  const k = key ?? ((v: T) => v);
  // Python's sort is stable also with reverse=True: equal keys keep their order (sort with a reversed comparator, do not reverse())
  arr.sort(reverse ? (a, b) => cmp(k(b), k(a)) : (a, b) => cmp(k(a), k(b)));
  return arr;
}
export function lt(a: unknown, b: unknown): boolean {
  return cmp(a, b) < 0;
}
export function cmp(a: unknown, b: unknown): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = cmp(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  const o = a as AnyRec;
  if (typeof o?.compareTo === 'function') return (o.compareTo as (x: unknown) => number)(b);
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
// any/all stop at the first decisive element without materializing (a managed history enumeration stays lazy)
export function any(x: Iterable<unknown>): boolean { for (const v of iter(x)) if (truthy(v)) return true; return false; }
export function all(x: Iterable<unknown>): boolean { for (const v of iter(x)) if (!truthy(v)) return false; return true; }
/** Python iteration protocol: dict → keys, everything else as is (managed enumerations are pulled lazily by the proxy iterator) */
export function iter<T = any>(x: Map<T, unknown>): IterableIterator<T>;
export function iter<T = any>(x: Iterable<T>): IterableIterator<T>;
export function iter<T = any>(x: ArrayLike<T>): IterableIterator<T>;
export function iter(x: object | null | undefined): IterableIterator<any>;
export function* iter(x: any): IterableIterator<any> {
  if (x == null) return;
  if (x instanceof Map) { yield* x.keys(); return; }
  if (typeof x[Symbol.iterator] === 'function') { yield* x; return; }
  yield* list(x);
}
/** generator expression `(f(v) for v in it if cond(v))`: lazy, so `any(x for x in history)` reads one element */
export function* gen<T = any, R = any>(x: Iterable<T> | ArrayLike<T> | object | null | undefined, map: (v: T) => R, filter?: (v: T) => boolean): IterableIterator<R> {
  for (const v of iter(x as Iterable<T>)) if (!filter || filter(v)) yield map(v);
}
export function abs(x: number): number { return Math.abs(x); }
export function round(x: number, digits = 0): number {
  // Python rounds half to even
  const f = 10 ** digits;
  const v = x * f;
  const r = Math.round(v);
  const res = Math.abs(v % 1) === 0.5 ? (r % 2 === 0 ? r : r - 1) * Math.sign(v) * Math.sign(r || 1) : r;
  return digits ? res / f : res;
}
export function int(x: unknown): number { return Math.trunc(Number(x)); }
export function float(x: unknown): number { return Number(x); }
export function isdigit(s: string): boolean { return s.length > 0 && /^[0-9]+$/.test(s); }
export function isalpha(s: string): boolean { return s.length > 0 && /^\p{L}+$/u.test(s); }
export function isalnum(s: string): boolean { return s.length > 0 && /^[\p{L}\p{N}]+$/u.test(s); }
export function isnumeric(s: string): boolean { return s.length > 0 && /^\p{N}+$/u.test(s); }
export function isspace(s: string): boolean { return s.length > 0 && /^\s+$/.test(s); }
export function isupper(s: string): boolean { return /\p{L}/u.test(s) && s === s.toUpperCase(); }
export function islower(s: string): boolean { return /\p{L}/u.test(s) && s === s.toLowerCase(); }
export function str(x: unknown): string { return x == null ? 'None' : typeof x === 'boolean' ? (x ? 'True' : 'False') : String(x); }
export function bool(x: unknown): boolean { return truthy(x); }
export function truthy(x: unknown): boolean {
  if (x == null || x === false || x === 0 || x === '') return false;
  if (Array.isArray(x)) return x.length > 0;
  if (x instanceof Map || x instanceof Set) return x.size > 0;
  if (isManaged(x) && managedTypeInfo(x)?.isEnumerable) {
    // a managed collection (IReadOnlyList<Security>, Dictionary): empty is falsy, as in Python
    if (typeof x.count === 'number') return x.count > 0;
    for (const _ of x as unknown as Iterable<unknown>) return true;
    return false;
  }
  return true;
}

/** set(iterable): equal managed values and Dates count once (Python set semantics), other values by identity */
export function set<T = any>(iterable?: Iterable<T> | null): Set<T> {
  const out = new Set<T>();
  if (iterable == null) return out;
  const special: T[] = [];
  for (const item of iter(iterable)) {
    if (item instanceof Date || isManaged(item)) {
      if (!special.some((v) => eq(v, item))) {
        special.push(item);
        out.add(item);
      }
    } else {
      out.add(item);
    }
  }
  return out;
}
export function next<T>(it: Iterable<T>, dflt?: T): T {
  for (const v of it) return v;
  if (arguments.length > 1) return dflt as T;
  throw new Error('StopIteration');
}
/** the numeric members of a bridge enum object (`for mode in DataMappingMode`, `len(DataMappingMode)`) */
export function enumValues(e: object): number[] {
  const seen = new Set<number>();
  for (const [k, v] of Object.entries(e)) if (typeof v === 'number' && !/^\d+$/.test(k)) seen.add(v);
  return [...seen];
}
export function divmod(a: number, b: number): [number, number] { return [Math.floor(a / b), a - Math.floor(a / b) * b]; }
export function floordiv(a: number, b: number): number { return Math.floor(a / b); }
export function mod(a: any, b: any): any {
  // timedelta % timedelta → timedelta (Python semantics: the result has the sign of the divisor)
  if (isSpan(a) || isSpan(b)) {
    const x = isSpan(a) ? a.totalMilliseconds : a, y = isSpan(b) ? b.totalMilliseconds : b;
    return TimeSpan.fromMilliseconds(((x % y) + y) % y);
  }
  return ((a % b) + b) % b;
}
/** datetime.timestamp(): seconds since the epoch (the wall clock is kept in the UTC fields) */
export function timestamp(d: Date): number { return d.getTime() / 1000; }
export function isclose(a: number, b: number, relTol = 1e-9, absTol = 0): boolean {
  return Math.abs(a - b) <= Math.max(relTol * Math.max(Math.abs(a), Math.abs(b)), absTol);
}
export function isinf(x: number): boolean { return x === Infinity || x === -Infinity; }
/** math.copysign */
export function copysign(a: number, b: number): number { return Math.abs(a) * (b < 0 || Object.is(b, -0) ? -1 : 1); }
/** `a and b` / `a or b` as values: the operand itself, not a boolean (lambda bar: self.called() and bar) */
export function and_(a: any, b: () => any): any { return truthy(a) ? b() : a; }
export function or_(a: any, b: () => any): any { return truthy(a) ? a : b(); }

/**
 * Brent's root finder (scipy.optimize.brentq / MathNet Brent.FindRoot): a root of f in [a, b] where f(a) and f(b) differ in sign
 */
export function brentq(f: (x: number) => number, a: number, b: number, xtol = 1e-8, maxiter = 100): number {
  let fa = f(a), fb = f(b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (Math.sign(fa) === Math.sign(fb)) throw new Error('brentq: f(a) and f(b) must have different signs');
  let c = a, fc = fa, d = b - a, e = d;
  for (let i = 0; i < maxiter; i++) {
    if (Math.sign(fb) === Math.sign(fc)) { c = a; fc = fa; d = b - a; e = d; }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
    const tol = 2 * Number.EPSILON * Math.abs(b) + xtol / 2;
    const m = (c - b) / 2;
    if (Math.abs(m) <= tol || fb === 0) return b;
    if (Math.abs(e) >= tol && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p: number, q: number;
      if (a === c) { p = 2 * m * s; q = 1 - s; }
      else { const qa = fa / fc, r = fb / fc; p = s * (2 * m * qa * (qa - r) - (b - a) * (r - 1)); q = (qa - 1) * (r - 1) * (s - 1); }
      if (p > 0) q = -q; else p = -p;
      if (2 * p < Math.min(3 * m * q - Math.abs(tol * q), Math.abs(e * q))) { e = d; d = p / q; }
      else { d = m; e = m; }
    } else { d = m; e = m; }
    a = b; fa = fb;
    b += Math.abs(d) > tol ? d : (m > 0 ? tol : -tol);
    fb = f(b);
  }
  throw new Error('brentq: failed to converge');
}

/**
 * System.Random with a seed: the .NET subtractive generator (Knuth), so `Random(387510346).Next(0, n)` gives the same
 * sequence as in C# (CustomFillModel in CustomModelsAlgorithm)
 */
export class Random {
  private readonly seedArray = new Int32Array(56);
  private inext = 0;
  private inextp = 21;
  constructor(seed: number = Date.now() | 0) {
    const MBIG = 2147483647, MSEED = 161803398;
    const subtraction = seed === -2147483648 ? 2147483647 : Math.abs(seed | 0);
    let mj = MSEED - subtraction;
    this.seedArray[55] = mj;
    let mk = 1;
    let ii = 0;
    for (let i = 1; i < 55; i++) {
      if ((ii += 21) >= 55) ii -= 55;
      this.seedArray[ii] = mk;
      mk = mj - mk;
      if (mk < 0) mk += MBIG;
      mj = this.seedArray[ii];
    }
    for (let k = 1; k < 5; k++) {
      for (let i = 1; i < 56; i++) {
        let n = i + 30;
        if (n >= 55) n -= 55;
        this.seedArray[i] -= this.seedArray[1 + n];
        if (this.seedArray[i] < 0) this.seedArray[i] += MBIG;
      }
    }
  }
  private internalSample(): number {
    const MBIG = 2147483647;
    let locINext = this.inext, locINextp = this.inextp;
    if (++locINext >= 56) locINext = 1;
    if (++locINextp >= 56) locINextp = 1;
    let retVal = this.seedArray[locINext] - this.seedArray[locINextp];
    if (retVal === MBIG) retVal--;
    if (retVal < 0) retVal += MBIG;
    this.seedArray[locINext] = retVal;
    this.inext = locINext;
    this.inextp = locINextp;
    return retVal;
  }
  private sample(): number { return this.internalSample() * (1.0 / 2147483647); }
  private sampleForLargeRange(): number {
    let result = this.internalSample();
    if (this.internalSample() % 2 === 0) result = -result;
    return (result + 2147483646.0) / 4294967293.0;
  }
  /** Next(), Next(max), Next(min, max) */
  next(a?: number, b?: number): number {
    if (a === undefined) return this.internalSample();
    if (b === undefined) return Math.trunc(this.sample() * a);
    const range = b - a;
    if (range <= 2147483647) return Math.trunc(this.sample() * range) + a;
    return Math.trunc(this.sampleForLargeRange() * range) + a;
  }
  nextDouble(): number { return this.sample(); }
}

/** Python `isinstance` over managed proxies, JS classes and primitives */
export function isinstance(x: unknown, types: unknown): boolean {
  const list_ = Array.isArray(types) ? types : [types];
  for (const t of list_) {
    if (t === Number) { if (typeof x === 'number') return true; continue; }
    if (t === String) { if (typeof x === 'string') return true; continue; }
    if (t === Boolean) { if (typeof x === 'boolean') return true; continue; }
    if (typeof t === 'function' && x instanceof t) return true;
  }
  return false;
}

// ---------------------------------------------------------------- dates: Python datetime over the JS Date of the bridge (UTC fields = wall clock)
// `x.year`, `d.month`, `t.hour` on values whose type the translator cannot see (lambdas over sorted expiries): Python datetime fields on Date
declare global {
  interface Date {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly hour: number;
    readonly minute: number;
    readonly second: number;
    readonly microsecond: number;
    /** Monday = 0 … Sunday = 6, as datetime.weekday() */
    weekday(): number;
  }
}
if (!Object.getOwnPropertyDescriptor(Date.prototype, 'year')) {
  const field = (get: (d: Date) => number) => ({ get(this: Date) { return get(this); }, configurable: true, enumerable: false });
  Object.defineProperties(Date.prototype, {
    year: field((d) => d.getUTCFullYear()),
    month: field((d) => d.getUTCMonth() + 1),
    day: field((d) => d.getUTCDate()),
    hour: field((d) => d.getUTCHours()),
    minute: field((d) => d.getUTCMinutes()),
    second: field((d) => d.getUTCSeconds()),
    microsecond: field((d) => d.getUTCMilliseconds() * 1000),
    weekday: { value(this: Date) { return (this.getUTCDay() + 6) % 7; }, configurable: true, enumerable: false, writable: true },
  });
}

/** datetime(y, m, d, H, M, S, us) */
function datetimeOf(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, microsecond = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, Math.floor(microsecond / 1000)));
}
/** datetime(y, m, d, …); datetime.combine(date, time): the date part plus a time of day (TimeSpan from `time(h, m, s)` or a Date's clock) */
export const datetime = Object.assign(datetimeOf, {
  combine(d: Date, t: TimeSpan | Date): Date {
    const ms = t instanceof Date ? t.getTime() % 86_400_000 : t.totalMilliseconds;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + ms);
  },
});
export function date(year: number, month: number, day: number): Date { return datetime(year, month, day); }
/** timedelta(days=, hours=, minutes=, seconds=, milliseconds=, weeks=) → TimeSpan (positional: days, seconds) */
export function timedelta(opts: number | { days?: number; seconds?: number; microseconds?: number; milliseconds?: number; minutes?: number; hours?: number; weeks?: number } = {}, seconds = 0): TimeSpan {
  const o = typeof opts === 'number' ? { days: opts, seconds } : opts;
  const ms = ((o.weeks ?? 0) * 7 + (o.days ?? 0)) * 86_400_000 + (o.hours ?? 0) * 3_600_000 + (o.minutes ?? 0) * 60_000 + (o.seconds ?? 0) * 1000 + (o.milliseconds ?? 0) + (o.microseconds ?? 0) / 1000;
  return TimeSpan.fromMilliseconds(ms);
}
/** DateTime + TimeSpan / timedelta arithmetic on JS Dates */
export function addSpan(d: Date, span: TimeSpan | Date | number): Date {
  const ms = typeof span === 'number' ? span : span instanceof Date ? span.getTime() : span.totalMilliseconds;
  return new Date(d.getTime() + ms);
}
export function subSpan(d: Date, span: TimeSpan | number): Date {
  return addSpan(d, -(typeof span === 'number' ? span : span.totalMilliseconds));
}
/** date - date → TimeSpan */
export function diff(a: Date, b: Date): TimeSpan {
  return TimeSpan.fromMilliseconds(a.getTime() - b.getTime());
}
export const year = (d: Date) => d.getUTCFullYear();
export const month = (d: Date) => d.getUTCMonth() + 1;
export const day = (d: Date) => d.getUTCDate();
export const hour = (d: Date) => d.getUTCHours();
export const minute = (d: Date) => d.getUTCMinutes();
export const second = (d: Date) => d.getUTCSeconds();
/** Monday = 0 like Python */
export const weekday = (d: Date) => (d.getUTCDay() + 6) % 7;
export const dateOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const timeOfDay = (d: Date): TimeSpan => TimeSpan.fromMilliseconds(d.getTime() - dateOf(d).getTime());
export function replace(d: Date, o: { year?: number; month?: number; day?: number; hour?: number; minute?: number; second?: number; microsecond?: number }): Date {
  return new Date(Date.UTC(o.year ?? d.getUTCFullYear(), o.month !== undefined ? o.month - 1 : d.getUTCMonth(), o.day ?? d.getUTCDate(), o.hour ?? d.getUTCHours(), o.minute ?? d.getUTCMinutes(), o.second ?? d.getUTCSeconds(), o.microsecond !== undefined ? Math.floor(o.microsecond / 1000) : d.getUTCMilliseconds()));
}
/** strftime subset: %Y %m %d %H %M %S %f %y %b %B %a %A %j %% */
export function strftime(d: Date, fmt: string): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return fmt.replace(/%([YmdHMSfybBaAj%])/g, (_, c) => {
    switch (c) {
      case 'Y': return String(d.getUTCFullYear());
      case 'y': return p(d.getUTCFullYear() % 100);
      case 'm': return p(d.getUTCMonth() + 1);
      case 'd': return p(d.getUTCDate());
      case 'H': return p(d.getUTCHours());
      case 'M': return p(d.getUTCMinutes());
      case 'S': return p(d.getUTCSeconds());
      case 'f': return p(d.getUTCMilliseconds() * 1000, 6);
      case 'b': return months[d.getUTCMonth()].slice(0, 3);
      case 'B': return months[d.getUTCMonth()];
      case 'a': return days[weekday(d)].slice(0, 3);
      case 'A': return days[weekday(d)];
      case 'j': return p(Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1, 3);
      default: return '%';
    }
  });
}
/** strptime subset: %Y %m %d %H %M %S %f (and literal separators) */
export function strptime(text: string, fmt: string): Date {
  const map: Record<string, string> = { Y: '(\\d{4})', m: '(\\d{1,2})', d: '(\\d{1,2})', H: '(\\d{1,2})', M: '(\\d{1,2})', S: '(\\d{1,2})', f: '(\\d{1,6})', y: '(\\d{2})' };
  const keys: string[] = [];
  const re = new RegExp('^' + fmt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%([YmdHMSfy])/g, (_, c) => { keys.push(c); return map[c]; }) + '$');
  const m = re.exec(text.trim());
  if (!m) throw new Error(`time data '${text}' does not match format '${fmt}'`);
  const v: Record<string, number> = { Y: 1900, m: 1, d: 1, H: 0, M: 0, S: 0, f: 0 };
  keys.forEach((k, i) => { v[k === 'y' ? 'Y' : k] = k === 'y' ? 2000 + Number(m[i + 1]) : Number(m[i + 1]); });
  return new Date(Date.UTC(v.Y, v.m - 1, v.d, v.H, v.M, v.S, Math.floor(v.f / 1000)));
}
/** str(datetime): 'YYYY-MM-DD HH:MM:SS' */
export function dateStr(d: Date): string {
  const s = strftime(d, '%Y-%m-%d %H:%M:%S');
  return d.getUTCMilliseconds() ? `${s}.${String(d.getUTCMilliseconds() * 1000).padStart(6, '0')}` : s;
}

// ---------------------------------------------------------------- string formatting

/** f"{x:.2f}" style format spec on one value */
export function fmt(value: unknown, spec: string): string {
  if (!spec) return value instanceof Date ? dateStr(value) : str(value);
  const m = /^([^{}]?[<>=^])?([+\- ])?(#)?(0)?(\d+)?([,_])?(\.(\d+))?([bcdeEfFgGnosxX%])?$/.exec(spec);
  if (!m) return value instanceof Date ? strftime(value, spec) : str(value);
  const [, align, sign, , zero, width, group, , precision, type] = m;
  let s: string;
  const num = typeof value === 'number' ? value : Number(value);
  switch (type) {
    case 'f': case 'F': s = num.toFixed(precision ? Number(precision) : 6); break;
    case '%': s = (num * 100).toFixed(precision ? Number(precision) : 6) + '%'; break;
    case 'e': case 'E': s = num.toExponential(precision ? Number(precision) : 6).replace(/e([+-])(\d)$/, 'e$10$2'); if (type === 'E') s = s.toUpperCase(); break;
    case 'd': s = String(Math.trunc(num)); break;
    case 'g': case 'G': s = String(Number(num.toPrecision(precision ? Number(precision) : 6))); break;
    case 'x': s = Math.trunc(num).toString(16); break;
    case 'X': s = Math.trunc(num).toString(16).toUpperCase(); break;
    case 's': s = str(value); break;
    default:
      s = typeof value === 'number' && precision ? String(Number(value.toPrecision(Number(precision)))) : value instanceof Date ? dateStr(value) : str(value);
  }
  if (group && /^-?\d/.test(s)) {
    const [intPart, frac] = s.replace('-', '').split('.');
    s = (s.startsWith('-') ? '-' : '') + intPart.replace(/\B(?=(\d{3})+(?!\d))/g, group) + (frac !== undefined ? '.' + frac : '');
  }
  if (sign === '+' && num >= 0 && type !== 's') s = '+' + s;
  else if (sign === ' ' && num >= 0 && type !== 's') s = ' ' + s;
  if (width && s.length < Number(width)) {
    const w = Number(width);
    const fill = zero ? '0' : ' ';
    const a = align?.slice(-1) ?? (zero ? '=' : type && 'bcdeEfFgGnoxX%'.includes(type) ? '>' : '<');
    if (a === '>' ) s = s.padStart(w, fill);
    else if (a === '^') { const left = Math.floor((w - s.length) / 2); s = fill.repeat(left) + s + fill.repeat(w - s.length - left); }
    else if (a === '=') { const neg = s.startsWith('-') || s.startsWith('+'); s = (neg ? s[0] : '') + s.slice(neg ? 1 : 0).padStart(w - (neg ? 1 : 0), fill); }
    else s = s.padEnd(w, fill);
  }
  return s;
}
/** "{} {:.2f}".format(a, b) / "%s" % x */
export function format(template: string, ...args: unknown[]): string {
  let auto = 0;
  return template.replace(/\{(\w*)(?::([^}]*))?\}/g, (_, name, spec) => {
    const v = name === '' ? args[auto++] : /^\d+$/.test(name) ? args[Number(name)] : (args[0] as AnyRec)?.[name];
    return fmt(v, spec ?? '');
  });
}
export function percentFormat(template: string, args: unknown): string {
  const values = Array.isArray(args) ? args : [args];
  let i = 0;
  return template.replace(/%(\.\d+)?([sdfi%])/g, (_, prec, t) => {
    if (t === '%') return '%';
    const v = values[i++];
    if (t === 'f') return Number(v).toFixed(prec ? Number(prec.slice(1)) : 6);
    if (t === 'd' || t === 'i') return String(Math.trunc(Number(v)));
    return str(v);
  });
}

// ---------------------------------------------------------------- collections

/** collections.deque(maxlen=) as an array with a bounded push to the right */
export class Deque<T> extends Array<T> {
  maxlen: number | null;
  constructor(items: Iterable<T> = [], maxlen: number | null = null) {
    super();
    this.maxlen = maxlen;
    for (const v of items) this.append(v);
  }
  append(v: T): void { this.push(v); if (this.maxlen !== null && this.length > this.maxlen) this.shift(); }
  appendleft(v: T): void { this.unshift(v); if (this.maxlen !== null && this.length > this.maxlen) this.pop(); }
  popleft(): T | undefined { return this.shift(); }
  static get [Symbol.species]() { return Array; }
}
export const deque = <T>(items: Iterable<T> = [], maxlen: number | null = null) => new Deque<T>(items, maxlen);

/** dict → Map helpers (Python dicts with Symbol keys need Map semantics) */
export function dict<K, V>(entries: Iterable<[K, V]> = []): Map<K, V> { return new Map(entries); }
export function items<K = any, V = any>(d: Map<K, V> | Iterable<unknown> | AnyRec): [K, V][] {
  if (d instanceof Map) return [...d.entries()];
  if (isManaged(d)) return (d.toArray as () => AnyRec[])().map((kv) => [kv.key as K, kv.value as V]);
  if (d && typeof d === 'object' && Symbol.iterator in d) return list(d as Iterable<AnyRec>).map((kv) => [kv.key as K, kv.value as V]);
  return Object.entries(d as AnyRec) as [K, V][];
}
export function keys<K = any>(d: Map<K, unknown> | AnyRec | Iterable<unknown>): K[] {
  if (d instanceof Map) return [...d.keys()];
  const o = d as AnyRec;
  if (o && o.keys && typeof o.keys !== 'function') return list(o.keys as Iterable<K>);
  if (isManaged(o)) return items<K, unknown>(o).map(([k]) => k);
  return Object.keys(o) as unknown as K[];
}
export function values<V = any>(d: Map<unknown, V> | AnyRec | Iterable<unknown>): V[] {
  if (d instanceof Map) return [...d.values()];
  const o = d as AnyRec;
  if (o && o.values && typeof o.values !== 'function') return list(o.values as Iterable<V>);
  if (isManaged(o)) return items<unknown, V>(o).map(([, v]) => v);
  return Object.values(o) as V[];
}
export function get<K, V>(d: Map<K, V>, key: K, dflt?: V | null): V | null;
export function get(d: unknown, key: unknown, dflt?: unknown): any;
export function get<K, V>(d: unknown, key: K, dflt: V | null = null): V | null {
  if (d instanceof Map) { const k = mapKey(d, key); return d.has(k) ? (d.get(k) as V) : dflt; }
  if (d == null) throw new TypeError(`cannot .get on ${String(d)}`);
  const o = d as AnyRec;
  if (typeof o.tryGetValue === 'function') {
    // TryGetValue(key, out value) → [found, value]
    const r = (o.tryGetValue as (k: K) => [boolean, V] | V | undefined)(key);
    if (Array.isArray(r) && r.length === 2 && typeof r[0] === 'boolean') return r[0] ? (r[1] as V) : dflt;
    return r === undefined ? dflt : (r as V);
  }
  if (typeof o.containsKey === 'function') return (o.containsKey as (k: K) => boolean)(key) ? (o.get as (k: K) => V)(key) : dflt;
  // a managed type with its own Get(x) method and no dictionary protocol (OrderTicket.Get(OrderField)): the call itself
  if (isManaged(o) && typeof o.get === 'function') return (o.get as (k: K) => V)(key);
  return Object.prototype.hasOwnProperty.call(o, String(key)) ? (o[String(key)] as V) : dflt;
}
export function setdefault<K, V>(d: Map<K, V>, key: K, dflt: NoInfer<V>): V {
  if (!d.has(key)) d.set(key, dflt);
  return d.get(key) as V;
}
export function pop<K, V>(d: Map<K, V>, key: K, dflt?: V): V | undefined {
  const v = d.has(key) ? d.get(key) : dflt;
  d.delete(key);
  return v;
}

/** Python exceptions → Error with the Python class name in the message prefix, so regression logs read the same */
export class PyError extends Error {
  constructor(kind: string, message = '') {
    super(message);
    this.name = kind;
  }
}
export const raise = (kind: string, message?: unknown) => new PyError(kind, message === undefined ? '' : str(message));

// ---------------------------------------------------------------- arithmetic over mixed Date / TimeSpan / number operands

const isSpan = (x: unknown): x is TimeSpan => typeof x === 'object' && x !== null && typeof (x as AnyRec).totalMilliseconds === 'number' && !(x instanceof Date);
const OPERATOR: unique symbol = Symbol.for('quantlean.operator') as any;
type Operand = { [OPERATOR]: (name: string, other: unknown, reversed: boolean) => unknown };
/** a user-defined operator of a managed operand (SecurityChanges + SecurityChanges, TimeSpan * 2): the proxy forwards to op_Addition & co. */
function managedOperator(name: string, a: unknown, b: unknown): any {
  if (isManaged(a)) return (a as unknown as Operand)[OPERATOR](name, b, false);
  return (b as unknown as Operand)[OPERATOR](name, a, true);
}
/** a + b: Date + TimeSpan, TimeSpan + TimeSpan, string concat, numbers, arrays, managed operators */
/** a managed List/IEnumerable (not a dictionary, not a string): `a + b` concatenates as pythonnet does */
const isManagedList = (x: unknown): boolean => {
  const info = isManaged(x) ? managedTypeInfo(x) : undefined;
  return !!info && !!info.isEnumerable && !info.isDictionary;
};
/** list.clear(): JS arrays, Sets/Maps and managed collections */
export function clear(x: unknown): void {
  if (Array.isArray(x)) x.length = 0;
  else ((x as AnyRec).clear as () => void)();
}
export function add(a: any, b: any): any {
  if (isManagedList(a) || isManagedList(b)) return [...iter(a), ...iter(b)]; // List<T> + List<T> through pythonnet concatenates
  if ((isManaged(a) || isManaged(b)) && !isSpan(a) && !isSpan(b)) return managedOperator('op_Addition', a, b);
  if (a instanceof Date && isSpan(b)) return addSpan(a, b);
  if (isSpan(a) && b instanceof Date) return addSpan(b, a);
  if (isSpan(a) && isSpan(b)) return a.add(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
  return a + b;
}
/** a - b: Date - Date → TimeSpan, Date - TimeSpan → Date, TimeSpan - TimeSpan, numbers */
export function sub(a: any, b: any): any {
  if ((isManaged(a) || isManaged(b)) && !isSpan(a) && !isSpan(b)) return managedOperator('op_Subtraction', a, b);
  if (a instanceof Date && b instanceof Date) return diff(a, b);
  if (a instanceof Date && isSpan(b)) return subSpan(a, b);
  if (isSpan(a) && isSpan(b)) return a.subtract(b);
  return a - b;
}
export function mul(a: any, b: any): any {
  if (isSpan(a) && typeof b === 'number') return TimeSpan.fromMilliseconds(a.totalMilliseconds * b);
  if (typeof a === 'number' && isSpan(b)) return TimeSpan.fromMilliseconds(b.totalMilliseconds * a);
  if (typeof a === 'string' && typeof b === 'number') return a.repeat(b);
  if (Array.isArray(a) && typeof b === 'number') return Array.from({ length: b }, () => a).flat();
  return a * b;
}
export function div(a: any, b: any): any {
  if (isSpan(a) && typeof b === 'number') return TimeSpan.fromMilliseconds(a.totalMilliseconds / b);
  if (isSpan(a) && isSpan(b)) return a.totalMilliseconds / b.totalMilliseconds;
  return a / b;
}
/** list.remove(x) / set.remove / managed Remove */
export function remove(container: unknown, item: unknown): void {
  if (Array.isArray(container)) {
    const i = container.findIndex((v) => eq(v, item));
    if (i < 0) throw new Error('ValueError: list.remove(x): x not in list');
    container.splice(i, 1);
    return;
  }
  if (container instanceof Set || container instanceof Map) { container.delete(item); return; }
  const o = container as AnyRec;
  if (typeof o.remove === 'function') { (o.remove as (x: unknown) => void)(item); return; }
  throw new TypeError('remove(): unsupported container');
}
export function copy<T>(x: T): T {
  if (Array.isArray(x)) return x.slice() as T;
  if (x instanceof Map) return new Map(x) as T;
  if (x instanceof Set) return new Set(x) as T;
  if (x && typeof x === 'object' && !isManaged(x)) return { ...(x as object) } as T;
  return x;
}
export function countOf(seq: Iterable<unknown>, item: unknown): number { return list(seq).filter((v) => eq(v, item)).length; }
export function indexOf(seq: Iterable<unknown>, item: unknown): number {
  const i = list(seq).findIndex((v) => eq(v, item));
  if (i < 0) throw new Error('ValueError: x not in list');
  return i;
}
/** Python truthiness in `if x:` for values that may be managed objects or collections */
export const test = truthy;
/** type(x).__name__ */
export function typeName(x: unknown): string {
  if (x == null) return 'NoneType';
  if (typeof x !== 'object') return typeof x;
  return (x as AnyRec).constructor?.name ?? 'object';
}

/** the numpy slice used by the regression algorithms: reductions over number arrays */
export const np = {
  pi: Math.PI,
  e: Math.E,
  nan: NaN,
  inf: Infinity,
  array: (x: Iterable<unknown>): number[] => list(x).map(Number),
  mean: (x: Iterable<unknown>): number => { const a = list(x).map(Number); return a.reduce((s, v) => s + v, 0) / a.length; },
  sum: (x: Iterable<unknown>): number => list(x).map(Number).reduce((s, v) => s + v, 0),
  prod: (x: Iterable<unknown>): number => list(x).map(Number).reduce((s, v) => s * v, 1),
  max: (x: Iterable<unknown>): number => Math.max(...list(x).map(Number)),
  min: (x: Iterable<unknown>): number => Math.min(...list(x).map(Number)),
  median: (x: Iterable<unknown>): number => { const a = list(x).map(Number).sort((p, q) => p - q); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; },
  var: (x: Iterable<unknown>, ddof = 0): number => { const a = list(x).map(Number); const m = a.reduce((s, v) => s + v, 0) / a.length; return a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - ddof); },
  std: (x: Iterable<unknown>, ddof = 0): number => Math.sqrt(np.var(x, ddof)),
  cumsum: (x: Iterable<unknown>): number[] => { let s = 0; return list(x).map((v) => (s += Number(v))); },
  diff: (x: Iterable<unknown>): number[] => { const a = list(x).map(Number); return a.slice(1).map((v, i) => v - a[i]); },
  isnan: (x: unknown): boolean => Number.isNaN(x),
  float64: Number,
  float32: Number,
  int64: (x: unknown): number => Math.trunc(Number(x)),
  int32: (x: unknown): number => Math.trunc(Number(x)),
};
