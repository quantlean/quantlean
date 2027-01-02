/**
 * JavaScript side of the JS ↔ C# bridge.
 *
 * Every managed object reachable from JS is represented by a proxy instance holding an integer handle (ObjectRegistry on the
 * C# side) and a type id (TypeRegistry). Proxy classes are created lazily per managed type; their members are resolved on first
 * access through Interop.MemberKind and then defined on the prototype, so later accesses are plain property lookups.
 *
 * Wire format (see Bridge/Marshal.cs):
 *   JS → C#: (values[], kinds[]) — kinds: 0 plain, 1 handle, 2 type id, 3 Int32Array of handles, 4 JSON string[], 5 undefined
 *   C# → JS: primitives as-is, Date for DateTime, Int32Array tagged [1,h,t] (ref), [2,h0,t0,...] (ref array), [3,typeId] (type), [[4],"json"] (dynamic object → plain object)
 */
import vm from 'node:vm';
import v8 from 'node:v8';

export const HANDLE = Symbol.for('quantlean.handle');
export const TYPE_ID = Symbol.for('quantlean.typeId');
const MANAGED_PROTO = Symbol.for('quantlean.managedPrototype');
const FROM_HANDLE = Symbol('fromHandle');

/** on a user class that extends a proxy class: the id of the managed type emitted for it */
const SUBCLASS_TYPE_ID = Symbol.for('quantlean.subclassTypeId');
const KIND_PLAIN = 0, KIND_HANDLE = 1, KIND_TYPE = 2, KIND_HANDLE_ARRAY = 3, KIND_STRING_ARRAY = 4, KIND_UNDEFINED = 5, KIND_FUNCTION = 6, KIND_ENTRIES = 7, KIND_DUCK = 8, KIND_DATE_ARRAY = 9, KIND_DATE_UTC = 10;
const OPERATOR = Symbol.for('quantlean.operator');
const DYNAMIC = Symbol.for('quantlean.dynamic');
const TAG_REF = 1, TAG_REF_ARRAY = 2, TAG_TYPE = 3, TAG_JSON = 4, TAG_DATE_UTC = 5;
/** set on a Date that came from a DateTime with DateTimeKind.Utc: it goes back to C# with that kind (a Date made in JS is Unspecified) */
const UTC_KIND = Symbol('quantlean.utc');

let exposedGc = null;
function getGc() {
  if (exposedGc !== null) return exposedGc || undefined;
  if (typeof globalThis.gc === 'function') return (exposedGc = globalThis.gc);
  try {
    v8.setFlagsFromString('--expose-gc');
    exposedGc = vm.runInNewContext('gc');
  } catch {
    exposedGc = false;
  }
  return exposedGc || undefined;
}

/**
 * @param {any} interop the exported QuantConnect.Node.Bridge.Interop class
 * @param {{ collectEvery?: number }} [options] collect(): proxies created since the last sweep before gc() is worth running (default 5000)
 */
export function createBridge(interop, options = {}) {
  const collectEvery = options.collectEvery ?? 5_000;
  /** @type {Map<number, WeakRef<object>>} handle → proxy */
  const live = new Map();
  /** @type {Map<number, WeakRef<Iterator>>} enumerator handle → the JS iterator pulling from it, for the ones dropped before their end */
  const openIterators = new Map();
  /** @type {Map<number, Function|object>} typeId → proxy class (or enum object) */
  const classes = new Map();
  /** @type {Map<number, any>} typeId → TypeInfo */
  const infos = new Map();
  let created = 0;
  let sweptAt = 0;
  /** JS functions handed to managed code (delegates, event handlers); functions cannot cross as JSObject so they go by id */
  const callbacks = [];
  const callbackIds = new WeakMap();

  function registerCallback(fn) {
    let id = callbackIds.get(fn);
    if (id === undefined) {
      id = callbacks.push(fn) - 1;
      callbackIds.set(fn, id);
    }
    return id;
  }

  /** user classes extending proxy classes, by class id (the managed twin type is emitted on first use) */
  const jsClasses = [];
  const jsClassIds = new WeakMap();
  /** handle to adopt by the next Managed constructor (an instance created on the managed side) */
  let pendingAdopt = null;
  /** managed types that keep their dedicated wrapper instead of an emitted subclass */
  let noEmit = null;

  function registerClass(cls) {
    let id = jsClassIds.get(cls);
    if (id === undefined) {
      id = jsClasses.push(cls) - 1;
      jsClassIds.set(cls, id);
    }
    return id;
  }

  /** the proxy class a user class ultimately extends (the nearest ancestor that owns a type id) */
  function proxyBaseOf(cls) {
    let c = cls;
    while (c && !Object.hasOwn(c, TYPE_ID)) c = Object.getPrototypeOf(c);
    return c;
  }

  function isUserSubclass(cls) {
    return typeof cls === 'function' && TYPE_ID in cls && !Object.hasOwn(cls, TYPE_ID);
  }

  function emitsSubclass(baseTypeId) {
    if (noEmit === null) noEmit = new Set([interop.ResolveType('QuantConnect.Algorithm.QCAlgorithm')]);
    return !noEmit.has(baseTypeId);
  }

  /** type id of the managed type emitted for a user class (registering both on first use) */
  function subclassTypeId(cls) {
    let id = cls[SUBCLASS_TYPE_ID];
    if (id !== undefined && Object.hasOwn(cls, SUBCLASS_TYPE_ID)) return id;
    const base = proxyBaseOf(cls);
    id = interop.SubclassType(registerClass(cls), base[TYPE_ID], cls.name);
    Object.defineProperty(cls, SUBCLASS_TYPE_ID, { value: id });
    classes.set(id, cls);
    return id;
  }

  const bridge = {
    interop,
    HANDLE,
    TYPE_ID,
    SUBCLASS_TYPE_ID,
    encodeArgs,
    encode,
    decode,
    wrap,
    classFor,
    typeInfo,
    resolveType,
    typeCatalog,
    sweep,
    collect,
    liveHandles: () => interop.LiveHandles(),
    /**
     * Dry run of the overload resolution (the overload matrix test): the signature of the overload `target.name(...args)`
     * would bind, without calling it. `target` is a proxy instance or a proxy class (static call, or an instance call whose
     * scoring needs no instance); `name` is the JS member name, '#ctor' the constructors. Throws when nothing binds and,
     * with strict, when two overloads tie.
     */
    bind(target, name, args, { strict = true, isStatic } = {}) {
      const [values, kinds] = encodeArgs(args);
      const isInstance = isManaged(target);
      isStatic ??= !isInstance && name !== '#ctor';
      return interop.Bind(target[TYPE_ID], isInstance ? target[HANDLE] : 0, name, values, kinds, isStatic, strict);
    },
    liveProxies: () => live.size,
    createdProxies: () => created,
    // host functions imported by C# ("lean-host" module)
    host: {
      invokeCallback(functionId, args) {
        const fn = callbacks[functionId];
        try {
          return encode(notAsync(fn(...args.map(decode)), fn.name || 'callback'));
        } catch (e) {
          throw rethrowable(e);
        }
      },
      invokeMember(target, name, args) {
        const key = findUserMember(target, name) ?? name;
        const member = target[key];
        if (typeof member !== 'function') throw new TypeError(`${key} is not a function on the algorithm instance`);
        try {
          return encode(notAsync(member.apply(target, args.map(decode)), key));
        } catch (e) {
          throw rethrowable(e);
        }
      },
      hasMember(target, name) {
        return hasUserMember(target, name);
      },
      memberArity(target, name) {
        const member = target[findUserMember(target, name) ?? name];
        return typeof member === 'function' ? member.length : -1;
      },
      getMember(target, name) {
        try {
          return encode(target[findUserMember(target, name) ?? name]); // a property may be spelled is_ready like a Python one
        } catch (e) {
          throw rethrowable(e);
        }
      },
      setMember(target, name, value) {
        try {
          target[findUserMember(target, name) ?? name] = decode(value);
        } catch (e) {
          throw rethrowable(e);
        }
      },
      /** "classId|name" of the class of a duck typed object, registering the class on first use */
      duckClass(target) {
        const cls = target.constructor;
        return `${registerClass(cls)}|${cls.name || 'Duck'}`;
      },
      /** the own enumerable properties of a duck typed object as entries JSON: data where `object` or a generic T is asked for */
      duckEntries(target) {
        return entriesJson(target);
      },
      /** the managed side created an instance of an emitted type (Clone, Reader, Activator): make its JS twin */
      createInstance(classId, handle) {
        const cls = jsClasses[classId];
        pendingAdopt = handle;
        try {
          return new cls();
        } catch (e) {
          throw rethrowable(e);
        } finally {
          pendingAdopt = null;
        }
      },
    },
  };

  /**
   * Prepares an exception thrown by user JS code for the managed side: a proxy of a managed exception is registered as
   * pending (C# rethrows the original), a JS error keeps its message and stack.
   */
  /**
   * The engine calls the strategy synchronously and reads the result before the next data point: a promise (an `async`
   * handler, a forgotten `await` chain) would run after the engine moved on, its rejection would vanish or kill the
   * worker without a message. Fail at once, naming the handler.
   */
  function notAsync(result, name) {
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      result.then(undefined, () => {}); // the engine stops on the error below, not on an unhandled rejection
      throw new TypeError(`${name} returned a Promise: algorithm handlers run synchronously inside the engine, which cannot wait for them. Remove 'async'/'await' from ${name}; asynchronous work (HTTP, files) is available through the synchronous API (download, objectStore) or must finish outside the handler`);
    }
    return result;
  }

  function rethrowable(e) {
    if (isManaged(e)) {
      interop.SetPendingException(e[HANDLE]);
      return new Error(`managed exception ${e[HANDLE]}`);
    }
    if (e instanceof Error && e.stack && !e.message.includes('\n')) {
      const copy = new Error(`${e.message}\n${e.stack.split('\n').slice(1).join('\n')}`);
      copy.stack = e.stack;
      return copy;
    }
    if (e !== null && typeof e === 'object' && !(e instanceof Error)) {
      // `throw { code: 42 }`: the managed side would only see "[object Object]"
      let text;
      try { text = JSON.stringify(e); } catch { text = Object.prototype.toString.call(e); }
      return new Error(`non-Error value thrown: ${text}`);
    }
    return e;
  }

  function typeInfo(typeId) {
    let info = infos.get(typeId);
    if (!info) {
      info = JSON.parse(interop.TypeInfo(typeId));
      infos.set(typeId, info);
    }
    return info;
  }

  function resolveType(fullName) {
    const id = interop.ResolveType(fullName);
    if (!id) throw new Error(`Managed type not found: ${fullName}`);
    return id;
  }

  function typeCatalog() {
    return JSON.parse(interop.TypeCatalog()).map(([fullName, id, isGenericDefinition]) => ({ fullName, id, isGenericDefinition }));
  }

  // ---------------------------------------------------------------- encoding

  function isManaged(value) {
    return value !== null && typeof value === 'object' && HANDLE in value;
  }

  /** JavaScript constructors standing for the primitive managed types in a type argument (Get<bool>, Get<decimal>, ...) */
  const PRIMITIVE_TYPES = new Map([[Boolean, 'System.Boolean'], [Number, 'System.Decimal'], [String, 'System.String'], [Date, 'System.DateTime'], [BigInt, 'System.Int64']]);
  const primitiveTypeIds = new Map();
  function primitiveTypeId(ctor) {
    let id = primitiveTypeIds.get(ctor);
    if (id === undefined) primitiveTypeIds.set(ctor, (id = interop.ResolveType(PRIMITIVE_TYPES.get(ctor))));
    return id;
  }

  function isTypeRef(value) {
    // a proxy class (function) or an enum (frozen object of its values); instances and delegate wrappers carry a HANDLE
    return value !== null && (typeof value === 'function' || typeof value === 'object') && TYPE_ID in value && !(HANDLE in value);
  }

  /** encodes call arguments: returns [values, kinds] */
  function encodeArgs(args) {
    const n = args.length;
    const values = new Array(n);
    const kinds = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      // a Set is a collection too (history(new Set([spy, ibm]), 5)): the array path below handles it
      const a = args[i] instanceof Set ? [...args[i]] : args[i];
      if (a === undefined) {
        values[i] = null;
        kinds[i] = KIND_UNDEFINED;
      } else if (a === null || typeof a === 'number' || typeof a === 'string' || typeof a === 'boolean') {
        values[i] = a;
      } else if (typeof a === 'function') {
        if (HANDLE in a) {
          values[i] = a[HANDLE]; // a managed delegate wrapped as a JS function
          kinds[i] = KIND_HANDLE;
        } else if (isUserSubclass(a)) {
          values[i] = subclassTypeId(a);
          kinds[i] = KIND_TYPE;
        } else if (isTypeRef(a)) {
          values[i] = a[TYPE_ID];
          kinds[i] = KIND_TYPE;
        } else if (PRIMITIVE_TYPES.has(a)) {
          // a JavaScript constructor names a primitive managed type where a type argument is wanted: ticket.get(Boolean, field)
          values[i] = primitiveTypeId(a);
          kinds[i] = KIND_TYPE;
        } else {
          values[i] = registerCallback(a);
          kinds[i] = KIND_FUNCTION;
        }
      } else if (isManaged(a)) {
        values[i] = a[HANDLE];
        kinds[i] = KIND_HANDLE;
      } else if (isTypeRef(a)) {
        values[i] = a[TYPE_ID];
        kinds[i] = KIND_TYPE;
      } else if (a instanceof Date) {
        values[i] = a;
        if (a[UTC_KIND]) kinds[i] = KIND_DATE_UTC; // came from a UTC DateTime: goes back with that kind
      } else if (ArrayBuffer.isView(a)) {
        values[i] = a;
      } else if (Array.isArray(a)) {
        if (a.length === 0) {
          values[i] = new Int32Array(0);
          kinds[i] = KIND_HANDLE_ARRAY;
        } else if (a.every(isManaged)) {
          values[i] = Int32Array.from(a, (x) => x[HANDLE]);
          kinds[i] = KIND_HANDLE_ARRAY;
        } else if (a.every((x) => typeof x === 'number')) {
          values[i] = Float64Array.from(a);
        } else if (a.every((x) => typeof x === 'string')) {
          values[i] = JSON.stringify(a);
          kinds[i] = KIND_STRING_ARRAY;
        } else if (a.every((x) => x instanceof Date)) {
          values[i] = Float64Array.from(a, (d) => d.getTime()); // → DateTime[] (dateRules.on([d1, d2]), universe.expiration([…]))
          kinds[i] = KIND_DATE_ARRAY;
        } else {
          throw new TypeError(`Cannot pass a mixed array to a managed method (argument ${i})`);
        }
      } else if (typeof a === 'bigint') {
        values[i] = Number(a);
      } else if (a instanceof Map || isPlainObject(a)) {
        values[i] = entriesJson(a); // → Dictionary<K,V> by the parameter type
        kinds[i] = KIND_ENTRIES;
      } else if (isDuck(a)) {
        values[i] = a; // instance of a plain JS class → implementation of the interface the parameter asks for
        kinds[i] = KIND_DUCK;
      } else {
        values[i] = a; // other JS object → JSObject
      }
    }
    return [values, kinds];
  }

  const BUILTIN_OBJECTS = new Set([Map, Set, WeakMap, WeakSet, Date, RegExp, Error, Promise, ArrayBuffer, Array]);

  /** an instance of a user class without managed base (a Python-style duck typed model) */
  function isDuck(value) {
    if (value === null || typeof value !== 'object' || isManaged(value) || ArrayBuffer.isView(value)) return false;
    const ctor = value.constructor;
    if (typeof ctor !== 'function' || ctor === Object || BUILTIN_OBJECTS.has(ctor)) return false;
    return Object.getPrototypeOf(value) !== Object.prototype && !(TYPE_ID in ctor);
  }

  function isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  /** a Map or plain object as JSON [key, value] pairs; proxies travel as {$h}, types as {$t}, dates as {$d} */
  function entriesJson(value) {
    const pairs = value instanceof Map ? [...value.entries()] : Object.entries(value);
    return JSON.stringify(pairs.map(([k, v]) => [entryScalar(k), entryScalar(v)]));
  }

  function entryScalar(v) {
    if (v === undefined || v === null) return null;
    const t = typeof v;
    if (t === 'number' || t === 'string' || t === 'boolean') return v;
    if (t === 'bigint') return Number(v);
    if (isManaged(v)) return { $h: v[HANDLE] };
    if (isTypeRef(v) || isUserSubclass(v)) return { $t: isUserSubclass(v) ? subclassTypeId(v) : v[TYPE_ID] };
    if (v instanceof Date) return v[UTC_KIND] ? { $d: v.getTime(), $utc: 1 } : { $d: v.getTime() };
    if (v instanceof Set) return [...v].map(entryScalar);
    if (Array.isArray(v)) return v.map(entryScalar);
    if (v instanceof Map || isPlainObject(v) || isDuck(v)) return { $entries: entriesJson(v) }; // a class instance inside data is data too
    throw new TypeError(`Cannot pass a ${v.constructor?.name ?? typeof v} inside a dictionary to managed code`);
  }

  /** encodes a single value returned to C# (callback / hook result) */
  function encode(value) {
    if (value === undefined || value === null) return null;
    const t = typeof value;
    if (t === 'number' || t === 'string' || t === 'boolean') return value;
    if (isManaged(value)) return Int32Array.of(TAG_REF, value[HANDLE], value[TYPE_ID]);
    if (t === 'function' && !isTypeRef(value)) throw new TypeError('Cannot return a function to managed code');
    if (isTypeRef(value)) return Int32Array.of(TAG_TYPE, value[TYPE_ID]);
    if (value instanceof Date) return value[UTC_KIND] ? { $d: value.getTime(), $utc: 1 } : value;
    // an Int32Array is what the tagged results below are made of: one a hook returns (supportedResolutions() as a typed array
    // of enum values) would be read by its first element as a handle, a handle array or a type; it travels as numbers
    if (value instanceof Int32Array) return Float64Array.from(value);
    if (ArrayBuffer.isView(value)) return value;
    if (value instanceof Set) value = [...value]; // a Set is a collection too
    if (Array.isArray(value)) {
      if (value.every(isManaged)) {
        const out = new Int32Array(1 + value.length * 2);
        out[0] = TAG_REF_ARRAY;
        value.forEach((v, i) => { out[1 + i * 2] = v[HANDLE]; out[2 + i * 2] = v[TYPE_ID]; });
        return out;
      }
      if (value.every((x) => typeof x === 'number')) return Float64Array.from(value);
      if (value.every((x) => typeof x === 'string')) return value;
      return { $tuple: JSON.stringify(value.map(entryScalar)) }; // mixed: [false, message] of an out-parameter override
    }
    if (t === 'bigint') return Number(value);
    if (value instanceof Map || isPlainObject(value)) return { $entries: entriesJson(value) };
    if (isDuck(value)) return { $duck: value };
    return value;
  }

  /** decodes a value returned by C# */
  function decode(value) {
    if (value === null || value === undefined) return null;
    // [[4], "json"]: a dynamic object (LEAN's Command payload of onCommand) as a plain JS object
    if (Array.isArray(value) && value.length === 2 && value[0] instanceof Int32Array && value[0][0] === TAG_JSON && typeof value[1] === 'string') return JSON.parse(value[1]);
    if (Array.isArray(value)) return value.map(decode); // [result, out1, ...] of a method with out parameters
    if (value instanceof Int32Array) {
      switch (value[0]) {
        case TAG_REF: return wrap(value[1], value[2]);
        case TAG_REF_ARRAY: {
          const out = new Array((value.length - 1) / 2);
          for (let i = 0; i < out.length; i++) out[i] = value[1 + i * 2] === 0 ? null : wrap(value[1 + i * 2], value[2 + i * 2]);
          return out;
        }
        case TAG_TYPE: return classFor(value[1]);
        case TAG_DATE_UTC: { const d = new Date(value[1] * 4294967296 + (value[2] >>> 0)); d[UTC_KIND] = true; return d; }
      }
    }
    return value;
  }

  // ---------------------------------------------------------------- object lifetime

  function wrap(handle, typeId) {
    if (handle === 0) return null;
    const existing = live.get(handle)?.deref();
    if (existing !== undefined && (existing[TYPE_ID] === typeId || existing instanceof classFor(typeId))) return existing;
    if (typeInfo(typeId).isDelegate) return wrapDelegate(handle, typeId);
    const cls = classFor(typeId);
    const instance = new cls(FROM_HANDLE, handle);
    track(instance, handle);
    return instance;
  }

  /** a managed delegate (TimeInForce.GoodTilDate: Func<DateTime, TimeInForce>) is callable from JS */
  function wrapDelegate(handle, typeId) {
    const fn = (...args) => {
      const [values, kinds] = encodeArgs(args);
      return decode(interop.InvokeDelegate(handle, values, kinds));
    };
    Object.defineProperty(fn, HANDLE, { value: handle });
    Object.defineProperty(fn, TYPE_ID, { value: typeId });
    track(fn, handle);
    return fn;
  }

  function track(instance, handle) {
    live.set(handle, new WeakRef(instance));
    created++;
  }

  /**
   * Releases the managed handles of proxies that are no longer referenced, if enough proxies were created since the last
   * sweep (collectEvery). Call it between engine steps, i.e. in a fresh JavaScript job: V8 keeps every WeakRef target
   * created or dereferenced during a job alive until the job ends (KeepDuringJob / ClearKeptObjects), so inside one job a
   * gc() frees nothing — which is why the engine runs step by step (BacktestRuntime, LiveRuntime) instead of as one call.
   */
  function collect({ force = false } = {}) {
    if (!force && created - sweptAt < collectEvery) return null;
    sweptAt = created;
    return sweep();
  }

  /**
   * Forces a GC (V8 --expose-gc, enabled at runtime; FinalizationRegistry callbacks would come too late) and releases the
   * handles whose WeakRefs are empty. Only effective at a job boundary, see collect().
   */
  function sweep() {
    const gc = getGc();
    const started = performance.now();
    if (!gc) return { released: 0, live: live.size, created, ms: 0, gc: false };
    gc();
    let released = 0;
    for (const [handle, ref] of live) {
      if (ref.deref() === undefined) {
        live.delete(handle);
        interop.Release(handle);
        released++;
      }
    }
    // an iterator taken by hand and dropped before its end: dispose its managed enumerator (a history pipeline holds readers)
    for (const [enumerator, ref] of openIterators) {
      if (ref.deref() === undefined) {
        openIterators.delete(enumerator);
        interop.EnumeratorDispose(enumerator);
        released++;
      }
    }
    return { released, live: live.size, created, ms: performance.now() - started, gc: true };
  }

  // ---------------------------------------------------------------- proxy classes

  // a hook is looked up under its camelCase name, then the C# spelling (OnData) and the Python one (on_data), like LEAN's Python
  // wrapper accepts both on_data and OnData
  const hookSpellings = new Map();
  function spellingsOf(name) {
    let spellings = hookSpellings.get(name);
    if (!spellings) {
      const pascal = name[0].toUpperCase() + name.slice(1);
      const snake = name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      spellings = [...new Set([name, pascal, snake])];
      hookSpellings.set(name, spellings);
    }
    return spellings;
  }

  /** the key under which the user's object (or a prototype up to the managed one) defines the hook `name`, or null */
  function findUserMember(target, name) {
    for (const spelling of spellingsOf(name)) {
      let obj = target;
      while (obj && !Object.prototype.hasOwnProperty.call(obj, MANAGED_PROTO)) {
        if (Object.prototype.hasOwnProperty.call(obj, spelling)) return spelling;
        obj = Object.getPrototypeOf(obj);
      }
    }
    return null;
  }

  function hasUserMember(target, name) {
    return findUserMember(target, name) !== null;
  }

  /**
   * On an instance of a JS subclass, the key of a member the user defined under another spelling than the managed one
   * (`is_ready` for `isReady`), or null; marks it as being redirected to, so that the member's own call of the camelCase
   * name (`this.onDataConsolidated(bar)` from `on_data_consolidated`) reaches the managed base instead of looping.
   */
  const redirecting = new WeakMap();
  function spelledMember(target, name) {
    if (!Object.hasOwn(target.constructor, SUBCLASS_TYPE_ID)) return null;
    const key = findUserMember(target, name);
    if (key === null || key === name) return null;
    let active = redirecting.get(target);
    if (!active) { active = new Set(); redirecting.set(target, active); }
    if (active.has(key)) return null;
    active.add(key);
    return key;
  }

  const missingInstance = new Map(); // typeId → Set(name)
  const missingStatic = new Map();

  function isMissing(map, typeId, name) {
    return map.get(typeId)?.has(name) ?? false;
  }
  function markMissing(map, typeId, name) {
    let set = map.get(typeId);
    if (!set) map.set(typeId, (set = new Set()));
    set.add(name);
  }

  /** defines an instance member on the proxy class prototype; returns the descriptor's value for the receiver */
  function defineInstanceMember(proto, typeId, name) {
    const kind = interop.MemberKind(typeId, name, false);
    // a virtual member a JS subclass may override: when the subclass defines it under another spelling (compute_next_value,
    // is_ready), reading the camelCase name on the instance reaches that definition; a sealed member always reaches the managed one
    const overridable = (kind === 'method' || kind === 'property' || kind === 'readonly') && interop.IsOverridable(typeId, name);
    switch (kind) {
      case 'method': {
        const fn = {
          [name](...args) {
            const key = overridable ? spelledMember(this, name) : null;
            if (key !== null) { try { return this[key](...args); } finally { redirecting.get(this).delete(key); } }
            const [values, kinds] = encodeArgs(args);
            return decode(interop.Call(this[HANDLE], name, values, kinds));
          },
        }[name];
        Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
        return true;
      }
      case 'property':
      case 'readonly':
      case 'field': {
        Object.defineProperty(proto, name, {
          get() {
            if (this[HANDLE] === undefined) return undefined;
            const key = overridable ? spelledMember(this, name) : null;
            if (key !== null) { try { return this[key]; } finally { redirecting.get(this).delete(key); } }
            return decode(interop.Get(this[HANDLE], name));
          },
          set: kind === 'readonly'
            // a managed member without a public setter: the JS object shadows it with its own value, as a Python attribute
            // would (the same as the lazy root does on the first write; an accessor without a setter would throw in strict mode)
            ? function (value) { Object.defineProperty(this, name, { value, writable: true, enumerable: true, configurable: true }); }
            : function (value) {
              const key = overridable ? spelledMember(this, name) : null;
              if (key !== null) { try { this[key] = value; } finally { redirecting.get(this).delete(key); } return; }
              const [values, kinds] = encodeArgs([value]);
              interop.Set(this[HANDLE], name, values[0], kinds[0]);
            },
          configurable: true,
        });
        return true;
      }
      case 'event': {
        Object.defineProperty(proto, name, {
          get() {
            const handle = this[HANDLE];
            const remove = (fn) => { const id = callbackIds.get(fn); return id === undefined ? false : interop.RemoveEventHandler(handle, name, id); };
            return {
              add: (fn) => interop.AddEventHandler(handle, name, registerCallback(fn)),
              subscribe: (fn) => interop.AddEventHandler(handle, name, registerCallback(fn)),
              remove,
              unsubscribe: remove,
            };
          },
          configurable: true,
        });
        return true;
      }
      default:
        return false;
    }
  }

  function defineStaticMember(cls, typeId, name) {
    const kind = interop.MemberKind(typeId, name, true);
    switch (kind) {
      case 'method': {
        const fn = {
          [name](...args) {
            const [values, kinds] = encodeArgs(args);
            return decode(interop.CallStatic(typeId, name, values, kinds));
          },
        }[name];
        Object.defineProperty(cls, name, { value: fn, writable: true, configurable: true });
        return true;
      }
      case 'type': {
        // nested public type: Futures.Indices, OptionPriceModels.QuantLib
        const nestedId = interop.NestedType(typeId, name);
        if (!nestedId) return false;
        Object.defineProperty(cls, name, { get: () => classFor(nestedId), configurable: true });
        return true;
      }
      case 'property':
      case 'readonly':
      case 'field':
        Object.defineProperty(cls, name, {
          get() { return decode(interop.GetStatic(typeId, name)); },
          set: kind === 'readonly' ? undefined : function (value) {
            const [values, kinds] = encodeArgs([value]);
            interop.SetStatic(typeId, name, values[0], kinds[0]);
          },
          configurable: true,
        });
        return true;
      default:
        return false;
    }
  }

  const dynamicDataCache = new Map(); // typeId → boolean
  function isDynamicData(typeId) {
    let known = dynamicDataCache.get(typeId);
    if (known === undefined) {
      known = false;
      for (let id = typeId; id; id = typeInfo(id).baseType) {
        if (typeInfo(id).fullName === 'QuantConnect.Data.DynamicData') { known = true; break; }
      }
      dynamicDataCache.set(typeId, known);
    }
    return known;
  }

  const indexerCache = new Map(); // typeId → whether the type has an indexer (`get(key)` resolves to it)
  function hasIndexer(typeId) {
    let known = indexerCache.get(typeId);
    if (known === undefined) { known = interop.MemberKind(typeId, 'get', false) === 'method'; indexerCache.set(typeId, known); }
    return known;
  }

  // The managed object most recently turned into a property key (`data.bars[symbol]`: JS coerces the key to a string before the
  // get trap runs, with Symbol.toPrimitive, hint 'string'). The trap reads it back when the key text is that object's, and hands
  // the indexer the object itself: a Symbol outside the SymbolCache has a string form the cache cannot turn back, and two
  // symbols of one ticker on two markets (BTCUSD on Coinbase and on Bitfinex) have one string form and one cache entry between
  // them, so the text alone read the wrong bar or none (round 115). One slot, consumed by the read that follows.
  let coercedKey = null;

  // Prototype at the root of every proxy class: resolves unknown instance members lazily
  const lazyInstanceRoot = new Proxy(Object.create(Object.prototype), {
    get(target, name, receiver) {
      if (typeof name !== 'string') return Reflect.get(target, name, receiver);
      if (name in Object.prototype) return Reflect.get(target, name, receiver);
      const typeId = receiver?.[TYPE_ID];
      if (typeId === undefined) return undefined;
      if (!isMissing(missingInstance, typeId, name)) {
        const cls = classFor(typeId);
        if (defineInstanceMember(cls.prototype, typeId, name)) return Reflect.get(cls.prototype, name, receiver);
        markMissing(missingInstance, typeId, name);
      }
      // custom data: dynamic properties live in the DynamicData storage (they survive Clone and fill forward)
      const handle = receiver[HANDLE];
      if (handle !== undefined && isDynamicData(typeId) && interop.Call(handle, 'hasProperty', [name], new Int32Array(1))) {
        return decode(interop.Call(handle, 'getProperty', [name], new Int32Array(1)));
      }
      // DynamicObject (Security): custom properties kept on the managed object (`security.feeFactor`)
      if (handle !== undefined && typeInfo(typeId).isDynamicObject && interop.DynamicHas(handle, name)) {
        return decode(interop.DynamicGet(handle, name));
      }
      // an indexer, as Python reads it: `window[0]`, `data.bars[symbol]` (the Symbol's string form), `securities['SPY']`; a key
      // the dictionary lacks reads as null, like `get(key)`
      if (handle !== undefined && hasIndexer(typeId)) {
        const key = coercedKey !== null && coercedKey.text === name ? coercedKey.proxy : /^-?\d+$/.test(name) ? Number(name) : name;
        coercedKey = null;
        const [values, kinds] = encodeArgs([key]);
        // a key the indexer cannot take (a word on a List<T>, an index past a list's end) reads as undefined, as any unknown name did
        try { return decode(interop.Call(handle, 'get', values, kinds)); } catch { return undefined; }
      }
      return undefined;
    },
    set(target, name, value, receiver) {
      if (typeof name !== 'string' || name in Object.prototype) return Reflect.set(target, name, value, receiver);
      const typeId = receiver?.[TYPE_ID];
      if (typeId !== undefined && !isMissing(missingInstance, typeId, name)) {
        const cls = classFor(typeId);
        if (defineInstanceMember(cls.prototype, typeId, name)) {
          // a read-only managed member: the JS object shadows it with its own value, as a Python attribute would
          if (Reflect.set(cls.prototype, name, value, receiver)) return true;
          return Reflect.defineProperty(receiver, name, { value, writable: true, enumerable: true, configurable: true });
        }
        markMissing(missingInstance, typeId, name);
      }
      const handle = receiver?.[HANDLE];
      if (typeId !== undefined && handle !== undefined && typeInfo(typeId).isDynamicObject) {
        // JS containers and functions stay JS objects (held as JSObject): `security.ordersFeesPrices = new Map()` keeps its identity
        receiver[DYNAMIC].set(name, value);
        return true;
      }
      if (typeId !== undefined && handle !== undefined && isDynamicData(typeId)) {
        const [values, kinds] = encodeArgs([name, value]);
        interop.Call(handle, 'setProperty', values, kinds);
        return true;
      }
      return Reflect.defineProperty(receiver, name, { value, writable: true, enumerable: true, configurable: true });
    },
    has(target, name) {
      return Reflect.has(target, name);
    },
  });

  // Prototype of every proxy class object: resolves unknown static members lazily
  const lazyStaticRoot = new Proxy(Object.create(Function.prototype), {
    get(target, name, receiver) {
      if (typeof name !== 'string' || name in Function.prototype) return Reflect.get(target, name, receiver);
      const typeId = receiver?.[TYPE_ID];
      if (typeId === undefined || isMissing(missingStatic, typeId, name)) return undefined;
      const cls = classFor(typeId);
      if (defineStaticMember(cls, typeId, name)) return Reflect.get(cls, name, receiver);
      markMissing(missingStatic, typeId, name);
      return undefined;
    },
    set(target, name, value, receiver) {
      // `MarketOnCloseOrder.submissionTimeBuffer = …`: resolve the static property first so the setter reaches the managed side
      const typeId = receiver?.[TYPE_ID];
      if (typeof name === 'string' && typeId !== undefined && !isMissing(missingStatic, typeId, name)) {
        const cls = classFor(typeId);
        if (defineStaticMember(cls, typeId, name)) return Reflect.set(cls, name, value, receiver);
        markMissing(missingStatic, typeId, name);
      }
      return Reflect.defineProperty(receiver, name, { value, writable: true, configurable: true, enumerable: true });
    },
  });

  class Managed {
    constructor(...args) {
      const typeId = new.target[TYPE_ID];
      if (args[0] === FROM_HANDLE) {
        this[HANDLE] = args[1];
        return;
      }
      if (pendingAdopt !== null) {
        // twin of an instance the managed side just created (see host.createInstance)
        this[HANDLE] = pendingAdopt;
        pendingAdopt = null;
        track(this, this[HANDLE]);
        return;
      }
      if (typeId === undefined) throw new Error('Managed proxy classes must be created with classFor()');
      const [values, kinds] = encodeArgs(args);
      let ref;
      if (isUserSubclass(new.target) && emitsSubclass(typeId)) {
        // `class X extends SomeManagedType`: the managed twin is an emitted subclass whose virtuals dispatch to this object
        const classId = registerClass(new.target);
        ref = interop.ConstructSubclass(classId, typeId, new.target.name, this, values, kinds);
        if (!Object.hasOwn(new.target, SUBCLASS_TYPE_ID)) {
          Object.defineProperty(new.target, SUBCLASS_TYPE_ID, { value: ref[2] });
          classes.set(ref[2], new.target);
        }
      } else {
        ref = interop.Construct(typeId, values, kinds);
      }
      // the managed side hands an existing handle back for a value it interns (a Symbol equal to one already held, see
      // ObjectRegistry): that handle has a proxy, and a second one would take its place in `live` and release the handle
      // under the first when it dies. `new Symbol(sid, ticker)` is then the proxy the strategy already holds, as === expects.
      const existing = live.get(ref[1])?.deref();
      if (existing !== undefined) return existing;
      this[HANDLE] = ref[1];
      // the runtime type can be more derived than the proxy class (factories), keep the proxy class type id for member lookup
      track(this, ref[1]);
    }

    get [TYPE_ID]() {
      return this.constructor[TYPE_ID];
    }

    toString() {
      return interop.Stringify(this[HANDLE]);
    }

    /**
     * Coercion as it was before this method existed (valueOf, then toString): a 'number' or 'default' hint gives the numeric value
     * where the object has one (an indicator, a data point) and the string form otherwise, so `timeOfDay < new TimeSpan(9, 30, 0)`
     * still compares the two TimeSpans' string forms as it always did; a 'string' hint gives the string form and remembers the
     * object for a bracket read keyed by it (round 115)
     */
    [Symbol.toPrimitive](hint) {
      if (hint !== 'string') {
        const n = interop.ToNumber(this[HANDLE]);
        if (!Number.isNaN(n)) return n;
        return interop.Stringify(this[HANDLE]);
      }
      const text = interop.Stringify(this[HANDLE]);
      coercedKey = { text, proxy: this };
      return text;
    }

    /** numeric value of objects with an implicit conversion to a number (indicators: `emaFast > emaSlow`, IndicatorDataPoint) */
    valueOf() {
      const n = interop.ToNumber(this[HANDLE]);
      return Number.isNaN(n) ? this : n;
    }

    /** JSON.stringify(managedObject): Newtonsoft serialization of the managed object, as JsonConvert.SerializeObject gives it; its string form when that fails */
    toJSON() {
      try {
        return JSON.parse(interop.ToJson(this[HANDLE]));
      } catch {
        return this.toString();
      }
    }

    equals(other) {
      if (isManaged(other)) return interop.Equals(this[HANDLE], other[HANDLE]);
      if (typeof other === 'string' || typeof other === 'number' || typeof other === 'boolean') return interop.EqualsPlain(this[HANDLE], other);
      return false;
    }

    hashCode() {
      return interop.HashCode(this[HANDLE]);
    }

    /** DynamicObject custom properties by name (`security["fee_factor"]`), or undefined for other types: {has, get, set} (used by the parity prelude's py.getItem/setItem) */
    get [DYNAMIC]() {
      const typeId = this[TYPE_ID];
      if (typeId === undefined || !typeInfo(typeId).isDynamicObject) return undefined;
      const handle = this[HANDLE];
      return {
        has: (name) => interop.DynamicHas(handle, name),
        get: (name) => decode(interop.DynamicGet(handle, name)),
        set: (name, value) => {
          const keepRaw = value instanceof Map || value instanceof Set || Array.isArray(value) || typeof value === 'function' || isPlainObject(value);
          const [values, kinds] = keepRaw ? [[value], [KIND_PLAIN]] : encodeArgs([value]);
          interop.DynamicSet(handle, name, values[0], kinds[0]);
        },
      };
    }

    /** a user-defined binary operator: proxy[Symbol.for('quantlean.operator')]('op_Addition', other, reversed) (used by the parity prelude's py.add & co.) */
    [OPERATOR](name, other, reversed = false) {
      const [values, kinds] = encodeArgs([other]);
      return decode(interop.Operator(this[HANDLE], name, values[0], kinds[0], reversed));
    }

    [Symbol.for('nodejs.util.inspect.custom')]() {
      return `${this.constructor.name}(${this.toString()})`;
    }

    toArray() {
      return decode(interop.ToArray(this[HANDLE]));
    }

    /**
     * Lazy iteration: items are pulled from the managed IEnumerator one at a time for the first 64, then in growing chunks of
     * up to 1024 for throughput (a consumer breaking out early has read at most the current chunk ahead of a C# foreach).
     * The enumerator's handle is released when the iterator finishes or is closed (for..of does both); an iterator taken by
     * hand and dropped (`coll[Symbol.iterator]().next()`) never runs its finally, so the sweep closes it once it is collected.
     */
    [Symbol.iterator]() {
      const info = typeInfo(this[TYPE_ID]);
      if (!info.isEnumerable) throw new TypeError(`${info.name} is not iterable`);
      const enumerator = interop.GetEnumerator(this[HANDLE]);
      const iterator = pull(enumerator);
      openIterators.set(enumerator, new WeakRef(iterator));
      return iterator;
    }
  }

  /** the items behind a managed enumerator handle (see Managed[Symbol.iterator]) */
  function* pull(enumerator) {
    let pulled = 0;
    let done = false;
    try {
      for (;;) {
        const chunk = pulled < 64 ? 1 : Math.min(1024, pulled);
        const raw = interop.EnumeratorNext(enumerator, chunk);
        if (raw === null || raw === undefined) { done = true; return; }
        const items = decode(raw);
        pulled += items.length;
        yield* items;
      }
    } finally {
      openIterators.delete(enumerator);
      if (done) interop.Release(enumerator);
      else interop.EnumeratorDispose(enumerator);
    }
  }
  Object.setPrototypeOf(Managed.prototype, lazyInstanceRoot);
  Object.setPrototypeOf(Managed, lazyStaticRoot);
  Managed.prototype[MANAGED_PROTO] = true;

  function makeEnum(info) {
    const values = { ...info.enumValues };
    const result = Object.create(null);
    for (const [name, value] of Object.entries(values)) {
      result[name] = value;
      if (!(value in result)) result[value] = name;
    }
    // the Python spelling of each member (Resolution.MINUTE, TimeInForce.GOOD_TIL_CANCELED), not enumerated
    for (const [name, value] of Object.entries(values)) {
      const python = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toUpperCase();
      if (python !== name && !(python in result)) Object.defineProperty(result, python, { value, enumerable: false });
    }
    Object.defineProperty(result, TYPE_ID, { value: info.id });
    Object.defineProperty(result, 'name', { value: info.name });
    Object.defineProperty(result, 'fullName', { value: info.fullName });
    return Object.freeze(result);
  }

  function classFor(typeId) {
    let cls = classes.get(typeId);
    if (cls) return cls;
    const info = typeInfo(typeId);
    if (info.isEnum) {
      cls = makeEnum(info);
      classes.set(typeId, cls);
      return cls;
    }
    const base = info.baseType ? classFor(info.baseType) : Managed;
    cls = { [info.name]: class extends base {} }[info.name];
    Object.defineProperty(cls, TYPE_ID, { value: typeId });
    Object.defineProperty(cls, 'fullName', { value: info.fullName });
    cls.prototype[MANAGED_PROTO] = true;
    // every managed prototype also carries the type id so lazy resolution works when accessed via a user subclass
    Object.defineProperty(cls.prototype, TYPE_ID, { value: typeId, configurable: true });
    // a dictionary entry destructures like a Map entry: `for (const [symbol, bar] of data.bars)`
    if (info.fullName.startsWith('System.Collections.Generic.KeyValuePair`2')) {
      Object.defineProperty(cls.prototype, Symbol.iterator, { value: function* () { yield this.key; yield this.value; }, configurable: true });
    }
    classes.set(typeId, cls);
    return cls;
  }

  return bridge;
}
