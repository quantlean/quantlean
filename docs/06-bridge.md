# JS ↔ C# bridge (Phase 3)

Code: C# — `lean/Lean.Node/Bridge/` (`ObjectRegistry`, `TypeRegistry`, `Marshal`, `MemberResolver`, `GenericInference`, `JsFunction`, `Interop`, `Host`), `lean/Lean.Node/Wrappers/AlgorithmJsWrapper.cs`; JS — `lib/bridge/index.mjs` (proxies), `lib/bridge/globals.mjs` (globals), `lib/engine/algorithm-loader.mjs` (loading the strategy module).

## Principle

JS never holds a managed object — only an integer handle (`ObjectRegistry`, a table with a free list, deduplication by reference) and a type id (`TypeRegistry`). For each managed type JS lazily builds a **proxy class** (`classFor(typeId)`); inheritance mirrors the C# hierarchy (`TradeBar → Bar → BaseData → Managed`). Proxy members are defined on first access: a `Proxy` trap at the root of the prototype chain asks `Interop.MemberKind(typeId, name)` and **defines** the method/accessor on the class prototype — after that it is an ordinary prototype lookup with no traps. Static members work the same way, via the prototype chain of the constructor itself (`TimeSpan.fromMinutes`, `QCSymbol.create`, `Market.USA`). Enums are frozen name↔value objects (`Resolution.Minute === 2`).

Therefore **the generator is not needed for operation** — any public member of any LEAN type is available from JS immediately. The generator (Phase 4) only produces `.d.ts` types for `tsc`.

## Protocol (Marshal.cs ↔ index.mjs)

JS → C#: `Interop.Call(handle, name, values[], kinds[])`. `values` is marshalled by the runtime as `JSType.Any` (number→double, string, bool, `Date`→`DateTime`, typed arrays→arrays, object→`JSObject`); `kinds[i]` says how to interpret `values[i]`:

| kind | value | C# |
|---|---|---|
| 0 plain | primitive, `Date`, typed array, `null` | as is (`Date` → `DateTime` with Kind=Unspecified, UTC fields = LEAN wall clock) |
| 10 date utc | `Date` marked by the bridge as coming from a UTC `DateTime` | `DateTime` with Kind=Utc (see the kind rule below) |
| 1 handle | number | object from `ObjectRegistry` |
| 2 type | number | `Type` from `TypeRegistry` (a proxy class passed as a value: `history(TradeBar, …)`) |
| 3 handle array | `Int32Array` of handles | `HandleArray` → converted to `T[]`/`IEnumerable<T>`/`List<T>` |
| 4 string array | JSON | `string[]` |
| 5 undefined | — | `Missing` → default parameter value |
| 6 function | id in the callback registry | `JsFunctionRef` → delegate of any signature with up to 6 parameters (`JsFunction`) |
| 7 entries | JSON of `[key, value]` pairs (`Map` or plain object; scalars as is, handle `{$h}`, type `{$t}`, date `{$d}`, nested `{$entries}`) | `JsEntries` → `Dictionary<K,V>` for a `Dictionary`/`IDictionary`/`IReadOnlyDictionary`/`IEnumerable<KeyValuePair>`/`object` parameter: `setParameters({...})`, `defaultMarkets = new Map(...)` |
| 8 duck | `JSObject` of an instance of an ordinary JS class (not a subclass of a managed type) | `JsDuck` → `JsSubclass.Implement(target, js)`: an implementation of the interface (or of an abstract class with a parameterless constructor) is emitted, with each member forwarding to the JS object — pythonnet-like duck typing `setSettlementModel(new CustomSettlementModel())` |

Functions cannot be passed as `JSObject` in an `Any` array (the runtime throws "JSObject proxy is not supported for function"), so they live in a JS registry and are passed by id; C# calls `[JSImport] invokeCallback(id, args)`.

C# → JS (`Marshal.Encode`): numbers of all types and `decimal` → `double`; enum → number; `DateTime` → `Date` (UTC fields = the algorithm's local time; a `DateTime` with Kind=Utc goes as `Int32Array [5, high, low]` of epoch milliseconds and JS marks the `Date` it builds); `string`, `bool`, `byte[]`, `double[]`, `string[]` — as is; `Type` → `Int32Array [3, typeId]`; **any other object** → `Int32Array [1, handle, typeId]`; enumerations of objects (`ToArray`) → `Int32Array [2, h0, t0, h1, t1, …]`. JS decodes the tag from the first element.

**DateTime kind.** LEAN tells a wall-clock time (`Time`, `new DateTime(2013, 10, 7)`, Kind=Unspecified) from an instant (`UtcTime`, an order's `Time`, an order event's `UtcTime`, Kind=Utc) by `DateTime.Kind`, and Newtonsoft serializes them differently (`2013-10-07T13:31:00` vs `…Z`). A JS `Date` has no kind, so the bridge carries it: a `Date` built from a UTC-kind `DateTime` is marked (a symbol property, `UTC_KIND`) and goes back to C# as kind 10 (an argument), as `{"$d": ms, "$utc": 1}` (a dictionary value, a callback result) and is decoded with Kind=Utc; a `Date` made in JS stays Unspecified. Before the rule a port that passed `this.utcTime` into `new SubmitOrderRequest(…)` or `new OrderEvent(…)` produced orders and closed trades whose times serialized without the `Z`, which the equivalence suite (03-testing.md) found on three algorithms; `tests/bridge/fixtures/DateKindAlgorithm.ts` checks the rule.

Hooks and callbacks C# → JS: `[JSImport] invokeMember(instance, "onData", args)` / `invokeCallback(id, args)` with already-encoded arguments; the result is decoded by `Marshal.DecodeJsResult`. The same forms work on the way back (JS result → C#): a `Map`/plain object arrives as `{ $entries: json }`, an instance of a JS class as `{ $duck: obj }`, a mixed array as `{ $tuple: json }`. A duck object returning from C# to JS (`security.settlementModel`) is decoded into the original JS object rather than into a proxy of its managed wrapper (`JsSubclass.TryGetDuckJs`).

### `out` and `ref` parameters

A method with `out` parameters (`CanSubmitOrder(security, order, out BrokerageMessageEvent message)`) behaves as in pythonnet: a call from JS returns an array `[result, out1, …]` (for `void` — only the `out`s), and the parameter itself is a placeholder (`null`). An override in a JS subclass receives `null` in place of the `out` parameter and **must** return the same kind of array (`return [false, message]`, like `return False, message` in Python): the emitted code unpacks it into the `out` references (`JsSubclass.InvokeTuple`). In the manifest the parameter is marked `out: true`; in the d.ts the return type is a tuple `[boolean, BrokerageMessageEvent | null]`. `ref` parameters (`QuoteBarConsolidator.AggregateBar(ref QuoteBar workingBar, QuoteBar data)`) work the same way, but the value *is passed in*: `[this.pending] = this.aggregateBar(this.pending, data)`; in the `.d.ts` the method returns `[QuoteBar]`. Overriding members with `ref` from JS is still not possible (emission skips them).

## Member resolution (MemberResolver)

- Name: `camelCase → PascalCase` (`setHoldings → SetHoldings`); the original name is accepted too. Aliases: `has → ContainsKey/Contains`, `length/size → Count/Length`, `toString`, `equals`; `get(key)`/`set(key, v)` → indexer (unless the first argument is a class type — then it is the generic `Get<T>`).
- Overloads: all candidates with a suitable arity (default parameters and `params` are taken into account); each argument gets a conversion score (`Marshal.TryConvert`): exact match 10, double→double 9, →decimal 8, →int 7, →enum 5, `op_Implicit/op_Explicit` (e.g. `string → Symbol`) 3, `object` 2, `null` 1. The highest total wins; overloads with `PyObject`/`ref`/`out` are excluded. Member lookup results are cached by `(Type, name, static)`.
- Generic methods: explicit type arguments as the first parameters (`history(TradeBar, symbol, 10)`, `addData(MyData, "BTC")`) or inference (`GenericInference`): unification of parameter types with the runtime types of the arguments (`IndicatorBase<T>` ← `SimpleMovingAverage`), and for `T : IBaseData` with a JS handler function (`consolidate(symbol, period, handler)`) — the symbol's subscription type by the rule of LEAN's PyObject overloads: `TradeBar`/`QuoteBar` are kept, otherwise `BaseData`.
- Events: `obj.someEvent.add(fn)`; property assignment `obj.prop = v` → setter with conversion.
- Diagnostics: `QC_BRIDGE_TRACE=1` (the worker calls `Interop.SetTrace(true)`) logs every rejected overload with the reason, the overload bound (`MemberResolver: bound QCAlgorithm.Consolidate(QuantConnect.Symbol symbol, System.TimeSpan period, System.Action<QuantConnect.Data.Market.TradeBar> handler) (score 118)`) and every tie. `QC_BRIDGE_STRICT=1` (`Interop.SetStrict`, `MemberResolver.Strict`) makes a tie an error (`AmbiguousMatchException` naming both overloads) instead of taking the first declared.
- Ties: two overloads with different parameter lists and the same score. Before the overload matrix (below) the first declared won silently; now the resolver knows the tie, logs it under trace, throws under strict, and breaks it when it can: among equal scores a delegate parameter with more arguments wins (a JS function ignores extra arguments and sees more: `Schedule.On(date, time, (name, time) => …)` binds `Action<string, DateTime>`, not `Action`), then a typed delegate result over `object` (`FundamentalUniverseFactory(market, settings, fn)` binds the `IEnumerable<Symbol>` selector, not the Python-friendly `Func<…, object>`), an `[Obsolete]` overload loses, and an array against a sequence interface of the same element type (`Symbol[]` / `IEnumerable<Symbol>`) is not a tie at all because both do the same thing.
- Explicit interface implementations (`FluentScheduledEventBuilder.Run` is `IFluentSchedulingRunnable.Run`, a private method with a qualified name) are found through the type's interfaces when the type itself has no member of that name.

## AlgorithmJsWrapper

Generated by the script `scripts/gen-algorithm-js-wrapper.py` from `AlgorithmPythonWrapper.cs` (1343 lines): the delegating `IAlgorithm` members are taken verbatim; the constructor and 20 hooks are rewritten. On creation the wrapper asks the host (`hasMember`) which hooks are defined in the JS class **itself** (prototype chain up to the proxy prototype) and calls those via JS; the rest go to the managed base. `onEndOfDay` is distinguished by `fn.length` (0 → without a symbol, 1 → with a symbol) — as in Python by the argument count.

The LEAN engine cast `IAlgorithm` to `AlgorithmPythonWrapper` in 4 places (`BrokerageTransactionHandler`, `BacktestingResultHandler`, `BaseRealTimeHandler`, `Engine.Dispose`). The patch introduces the interface `QuantConnect.Algorithm.IAlgorithmWrapper` (`BaseAlgorithm`, `SignalExport`, `Execution`, `IsOnEndOfDay*Implemented`, `IDisposable`), which both wrappers implement — see 04-lean-patches.md.

## Creating a strategy

`class MyAlgo extends QCAlgorithm` — the proxy class constructor immediately creates a managed `QCAlgorithm` (`Interop.Construct`) and stores the handle in `this[HANDLE]`. The loader (`bindJsAlgorithm`) imports the module (Node 22 strips TS types itself — "erasable syntax only": no `enum`, `namespace`, parameter properties), picks the class (`default` → the only subclass of `QCAlgorithm` → by name), creates an instance and registers it with `Interop.CreateAlgorithm(instance, handle)` → `NodeSetupHandler.AlgorithmFactory` will return `AlgorithmJsWrapper`.

## Exceptions

- C# → JS: an exception in `Interop.*` arrives as a JS `Error` (`ManagedError`) with `message` and `managed_stack`; proxies do not catch it.
- JS → C#: an error in a hook/callback → `JSException` with the message and the JS stack → LEAN marks `RuntimeError` (test `tests/bridge/bridge.test.mjs`). If a **proxy of a managed exception** is thrown from JS (`throw new RegressionTestException("…")`), the host registers it before rethrowing (`Interop.SetPendingException`), and `Marshal.GuardJsCall` on the C# side rethrows the original object.

- **Every handler the engine calls** behaves the same (`tests/bridge/errors.test.mjs`, fixture `ErrorSitesAlgorithm.ts`): `initialize`, `onData`, a universe filter, an indicator's `updated` event, a `consolidate` callback, a scheduled event, `onOrderEvent`, `onSecuritiesChanged`, `onEndOfDay`, `onEndOfAlgorithm` — the runtime error carries the message and the JS stack with the strategy's file and line, and the result files are still written. A thrown string keeps its text; a thrown plain object becomes `non-Error value thrown: {"code":42}` (`rethrowable`). The summary's `hasRuntimeError` is the flag to read: `status` is LEAN's own state, which stays `Running` after an error in initialization (the manager never ran) and reads `Completed` after an error inside the data feed, such as a universe filter (the synchronizer records it and the manager ends normally); LEAN's regression algorithms declare exactly these states (`CoarseFineAsyncUniverseRegressionAlgorithm`: `Running`), so the regression harness depends on them.
- **Code that leaves the step** (`setTimeout`, a promise's `then`, a fire-and-forget `async` method) runs between engine steps, at the earliest at the next step boundary: every 2000 slices, every 25000 new handles, and at the first slice of a new day. It then sees the clock of the last slice processed; an order placed from it is accepted and processed with the next step (`tests/strategies/fixtures/AsyncMisuseWorkbench.ts`). A timer still pending when the run ends never fires.
- **Async handlers are refused.** The engine calls the strategy synchronously and reads the result before the next data point; a handler declared `async` (or returning a promise) would run its continuation after the engine moved on, and its rejection would vanish or kill the worker without a message. `invokeMember`/`invokeCallback` throw at the first promise returned (`onData returned a Promise: algorithm handlers run synchronously inside the engine ...`), which ends the backtest with that runtime error (`AsyncHandlerAlgorithm.ts`).

A property getter that throws (`spy.id.strikePrice` of an equity identifier: LEAN's "OptionRight is only defined for option symbols") surfaces its own exception: `MemberResolver.ReadProperty` unwraps the `TargetInvocationException` of reflection like the method and constructor paths do, so the user never sees "Exception has been thrown by the target of an invocation".

## Object lifetime

JS holds a `Map<handle, WeakRef<proxy>>`; `bridge.collect()` enables `--expose-gc` on the fly (`v8.setFlagsFromString` + `vm.runInNewContext('gc')`), calls `gc()` and releases the handles whose `WeakRef`s have been emptied (`Interop.Release`) once ≥ 5000 proxies have been created since the previous pass (`collectEvery`). The same managed object (by reference) always gets one handle and one proxy as long as the proxy is alive.

What the strategy retains is what stays alive (`RetainedHandlesAlgorithm.ts`): keeping every minute bar of a week leaves ~1950 handles plus the last step's unswept proxies, keeping a window of 50 leaves a few hundred, with the same number of proxies created; sixteen years of daily data for five equities (`LongDailyAlgorithm.ts`, ~68000 proxies) end with a few hundred live handles.

**Why the engine runs in steps ([ADR-25](02-architecture-decisions.md)).** V8 keeps the target of every `WeakRef` created or dereferenced in the current job until the end of that job (KeepDuringJob/ClearKeptObjects) — within a single synchronous job `gc()` frees no proxy at all, and `FinalizationRegistry` likewise fires only between jobs. Therefore a backtest, like live, runs in steps: `BacktestStart()` runs the engine until the first pause, `BacktestStep()` runs the next portion; the pause is provided by `NodeBacktestSynchronizer` (`Providers/`), which every `backtest-step-slices` slices (2000 by default, a `lean.json` key) yields a `null` slice, and the `AlgorithmManager` loop parks on `WaitForDataAsync` — the same mechanism as the live gate. Between steps the host (`lib/engine/job.mjs`) does a `setImmediate` (job boundary) and `bridge.collect()`; `LiveDriver.step` calls `collect()` after each `LiveStep`. Proxies retained by the strategy (symbols, indicators, a saved bar) stay alive as long as they are referenced; before this, all proxies of a backtest lived until its end, and the tick-level `RegressionAlgorithm` (2.7 million slices) ran out of memory.

## Names in TS

Globals are installed by `installGlobals`: all public types of the `QuantConnect.*` assemblies by short name with namespace priority (`QuantConnect` → `.Algorithm` → `.Data` → `.Data.Market` → … see the list in `globals.mjs`), plus `System.TimeSpan/DateTime/Guid/Math/DayOfWeek`; the `Lean` object has the same names, and `Lean.type('Full.Name')` gives any type. Collision with JS: the managed `Symbol` is available as **`QCSymbol`** (and `Lean.Symbol`). Additions to the porting table in PLAN.md §8:

| Python | TypeScript |
|---|---|
| `Symbol.create("SPY", SecurityType.EQUITY, Market.USA)` | `QCSymbol.create('SPY', SecurityType.Equity, Market.USA)` |
| `self.time.time() != time(9, 30)` | `this.time.getUTCHours() !== 9 \|\| this.time.getUTCMinutes() !== 30` (UTC fields = the algorithm's local time) |
| `isinstance(bar, QuoteBar)` / `type(bar) == QuoteBar` | `bar instanceof QuoteBar` (proxy classes inherit like C#) |
| `consolidator.data_consolidated += self.handler` | `consolidator.dataConsolidated.add((s, bar) => …)` |
| `raise RegressionTestException("…")` | `throw new RegressionTestException('…')` (or any JS `Error`) |
| `order_event.status == OrderStatus.FILLED` | `orderEvent.status === OrderStatus.Filled` (enums are numbers) |
| `FuncSecuritySeeder(self.get_last_known_prices)` | `new FuncSecuritySeeder((s: Security) => this.getLastKnownPrices(s))` |
| `coin["High"] = float(data[2])` (PythonData) | `coin.high = Number(data[2])` (`declare high: number` in a class `extends JsData`) |
| `datetime.strptime(data[1], "%Y-%m-%d")` | `new Date(Date.UTC(y, m - 1, d))` (UTC fields = data time) |

### What a user's TypeScript hits (from `tests/strategies/`)

- **A class field named like a member of QCAlgorithm hides it.** `private sma!: SimpleMovingAverage` next to `this.sma(symbol, 10)` fails with `this.sma is not a function`: the field is defined (undefined) before `initialize` runs. A field named like a property (`time`, `portfolio`, `alpha`) hides the engine's value. `tsc` reports the clash; the loader also warns on the console when the class is instantiated. Prefix such fields (`_sma`).
- **Numbers from indicators.** An indicator converts implicitly where C# accepts a decimal (`plot(chart, series, rsi)`, `setHoldings(symbol, weight)`): the typings say `number | IndicatorBase` for decimal parameters. Relational operators are not typed on objects: write `+rsi < 30` or `rsi.current.value < 30` (the runtime `valueOf` makes both work).
- **Helper types at global scope.** `Enumerable<T>`, `ManagedList<T>`, `ManagedCollection<T>`, `ManagedDictionary<K, V>`, `KeyValuePair<K, V>`, `ManagedEvent<F>` and `ManagedType<T>` are declared under `Lean` and aliased globally, so a selector parameter or an override can name them without the prefix (`(constituents: Enumerable<ETFConstituentUniverse>) => ...`, `onMarginCall(requests: ManagedList<SubmitOrderRequest>)`).
- **Static fields keep their C# names** (`TimeSpan.Zero`, `Universe.Unchanged`, `Color.Red`); the runtime also answers the camelCase spelling, the typings do not.
- **Arrays behind interfaces.** A member declared `IEnumerable<T>` (or any non-array type) whose value is a T[] at runtime (`Insight.group`) is an `Enumerable<T>` proxy in JS, as typed: `toArray()`, `for...of`, spread, `length`; a member declared `T[]` is a JS array (`MemberResolver.Call`/`ReadProperty` → `Marshal.ByDeclaredType`).
- **Enumerables.** A member that returns `IEnumerable<T>` and may be overridden (`createUniverses`, interface members such as `getOptionContractList`) is typed `Iterable<T>` so an override can return an array: materialize with `[...x]`. Other returns are `Enumerable<T>` (`toArray()`), `ManagedList<T>` (`count`, `get(i)`) or `ManagedCollection<T>` (`count`, `contains`). `GeneratedInsightsCollection.insights` is an `Insight[]`: a JS array, `length`.
- **Dictionaries.** `get(key)` is the C# indexer and throws for a missing key (LEAN's own message for `optionChains`); test with `containsKey` first, or use `tryGetValue`.
- **Nested static classes** are reached through the parent: `OptionPriceModels.QuantLib.crankNicolsonFD()`; `OptionPriceModels` itself has `blackScholes`, `binomialCoxRossRubinstein`, `forwardTree`, `null`.
- **`new RollingWindow<TradeBar>(5)`** is typed (LEAN's non-generic `RollingWindow` closes `RollingWindow<object>`; the typings declare it generic).
- **Non-erasable TypeScript** (`enum`, `const enum`, parameter properties `constructor(private x: number)`, namespaces) runs: the loader transpiles with Babel. The repository's own strict type-check (`tsconfig.json`, `erasableSyntaxOnly`) refuses it, so the fixtures use `as const` objects and declared fields; a project made by `quantlean init` type-checks without that flag.
- **Events.** `indicator.updated.add(fn)` subscribes, `remove(fn)` (or `unsubscribe`) takes the same function off again; `subscribe` is an alias of `add`. The handler gets the sender and the event data.
- **A proxy as a JS value.** `String(x)` and template literals call the managed `ToString`; `JSON.stringify` gives the managed JSON (a `Symbol` is `{"value","id","permtick"}`, a `Security` is `{}`); `instanceof` follows the managed hierarchy; the same managed object is always the same proxy (`===` holds), an equal object created again is not (`equals`); members resolve lazily, so `'price' in security` is false and `Object.keys` is empty; `securities['SPY']` is undefined, the indexer is `get`.
- **Collections.** Arrays, `Map`s and plain objects are collections to the bridge, and so is a `Set` (`history(new Set([spy, ibm]), 5)`); a nested array inside one is refused as mixed.
- **Anything where a string is expected** converts to its text as a last resort, as Python's `str()` does for LEAN's `Debug(PyObject)` overloads: `debug(true)`, `debug(3.5)`, `debug([1, 2.5])` (`[1, 2.5]`), `debug({ a: 1 })` (JSON), `debug(bar)` (the managed `ToString`); an integer takes `Debug(int)`. The lowest score, so every other overload wins when one accepts the value (`Marshal.TryStringify`).
- **Non-finite numbers.** `NaN` or `Infinity` where C# wants a decimal or an integer matches no overload; the error names the argument.
- **Writing a read-only member** (`insight.confidence = 0.9`) lands on the JS object and leaves the engine's value alone, on the first write and on every later one.
- **Base strategies.** `export abstract class BaseStrategy extends QCAlgorithm` next to `export class MyStrategy extends BaseStrategy`: the loader picks the leaf.
- **Parameters in field initializers** work: the job's parameters are applied when the managed algorithm is constructed, before the class fields initialize (the engine's own `SetParameters` comes later and sets the same values).
- **`Color`** (`System.Drawing.Color`) is a global like `TimeSpan`: `series.color = Color.Red`, `Color.fromArgb(...)`. It is a BCL type outside the API assemblies, listed in `TypeRegistry.ExtraApiTypes` so that the manifest describes it and `Lean.type`/the globals find it (`SYSTEM_TYPES` in `lib/bridge/globals.mjs`).
- **Plain objects to generic methods** (`objectStore.saveJson(key, { a: 1 })`) become `Dictionary<string, object>`, nested objects included, so the JSON written is the user's; `readJson<T>` wants a managed type, plain JSON is `JSON.parse(objectStore.read(key))`.

### Nested types and protected members

Public nested types (`Futures.Indices`, `Futures.Metals`, `OptionPriceModels.QuantLib`) are static members of the declaring type: `MemberResolver.MemberKind` returns `"type"`, `Interop.NestedType(typeId, name)` gives the id of the nested type, and the proxy defines a getter on the class that returns the nested type's class; they do not become globals (in the d.ts — `Futures_Indices`, accessed as `Futures.Indices.SP500EMINI`). Protected (`IsFamily`) members are visible to the resolver — a JS subclass can call `super.shouldEmitInsight(...)` and the engine calls its override; private/internal members, fields and events remain inaccessible.

## JS subclasses of managed types (JsSubclass.cs)

`class X extends ManagedType` for any non-sealed type (except `QCAlgorithm`, which goes through `AlgorithmJsWrapper`) gets a **real managed subclass**, assembled at runtime via `System.Reflection.Emit` (`Bridge/JsSubclass.cs`; the `TestReflectionEmit`/`TestEmitOverride` probes showed that both `TypeBuilder` and method bodies via `ILGenerator` work in browser-wasm). So the engine sees an ordinary C# object: `Activator.CreateInstance`, `Clone()`, `GetBaseDataInstance()`, `SecurityIdentifier.TypeMapping` — everything works without special wrappers.

- **Type name** — `QuantConnect.Node.Js.<JSClassName>` (no suffixes: LEAN puts `Type.Name` into the custom data symbol — `BTC.Bitcoin` — and into `TypeMapping`; only a second *different* JS class with the same name gets the `_2` suffix).
- **Overriding**: for every virtual method/property of the base an override is emitted that asks `Host.HasMember(js, name)` (own properties of the JS object and of its prototypes up to the managed type's proxy prototype) and either calls the JS method (`Host.InvokeMember`) or does `call base`; an abstract member without a JS implementation → `NotImplementedException` with a clear message. Overloads are distinguished by arity (`Host.MemberArity`). `super.x()` from JS does not loop: `Interop.Call/Get/Set` set an `EnterBaseCall(target, member)` marker, and with it the override goes to the base.
- **Skipped**: `Equals/GetHashCode/Finalize/MemberwiseClone`, generic methods, byref parameters, `[Obsolete]` overloads and overloads with `TextReader/Stream` (otherwise the emitted `Reader(config, StreamReader, …)` made `ImplementsStreamReader()` choose the stream path, and JS received a `StreamReader` instead of a string — `line.trim is not a function` on every line of the file).
- **Instances created from C#** (`Clone`, `Reader`, `Activator`): the constructor of the emitted type calls `JsSubclass.OnConstructed`, which creates a JS twin via `Host.CreateInstance(classId, handle)` (`new cls()` with `pendingAdopt`), so JS methods see a `this` of their own class. One managed object ↔ one JS object (as for ordinary proxies).
- **Passing to the API**: `encodeArgs` passes a user class as `KIND_TYPE` with the id of the emitted type, so `addData(Bitcoin, 'BTC')`, `history(Bitcoin, …)`, `slice.get(Bitcoin)` treat it like a C# type.
- **DynamicData**: for subclasses (including `JsData`) unknown proxy properties (`coin.high = 1`) go to the managed object's `setProperty/getProperty` — they survive `Clone()` and fill-forward (the analogue of `coin["High"]` in PythonData).

Base classes for common cases — `Api/JsBases.cs` (namespace `QuantConnect.Node`, globals):

| Python | TypeScript | Notes |
|---|---|---|
| `class Bitcoin(PythonData)` + `get_source`, `reader` | `class Bitcoin extends JsData` + `getSource`, `reader` | `EndTime` is independent of `Time` (as in PythonData); dynamic fields — `declare high: number` |
| `class CSMA(PythonIndicator)` + `update(input) -> bool`, `self.value`, `self.warm_up_period` | `class CSMA extends JsIndicator` + `update(input: IBaseData): boolean`, `this.value`, `this.warmUpPeriod` | `JsIndicator` seals `Update(IBaseData)` to account for `Samples/Current/Updated`; `update` from JS is the `ComputeNextValue` hook; `isReady` is the return value of `update` or the `isReady` field |
| `class Model(AlphaModel)` + `update(algorithm, data)` | `class Model extends AlphaModel` + `update(algorithm, data): Insight[]` | virtual methods in the `.d.ts` return `Iterable<T>` so that an array can be returned |
| `class C(PythonConsolidator)` + `update`, `scan`, `self.working_data`, `self.on_data_consolidated(self, bar)` | `class C extends JsConsolidator` + `update(data)`, `scan(time)`, `this.workingData`, `this.onDataConsolidated(bar)` | `inputType`/`outputType` are assigned a type (`this.inputType = QuoteBar`); `consolidated` is set after the event, the window (`current`, `previous`, `window.count`) — before it; ADR-18 |
| `class D(QuoteBarConsolidator)` + `update`/`scan` + `self.aggregate_bar(bar, data)` | `class D extends QuoteBarConsolidator` + `[this.pending] = this.aggregateBar(this.pending, data)`, `this.onDataConsolidated(bar)` | protected members are accessible; the `ref` parameter is returned in a tuple |

- **Indicators**: an emitted subclass of `IndicatorBase` also implements `IIndicatorWarmUpPeriodProvider` (as LEAN's `PythonIndicator` does): `WarmUpPeriod` reads the JS member `warmUpPeriod` when the class has one, else 0, so `warmUpIndicator()` and the automatic warm-up of `registerIndicator()` fill a TypeScript indicator from history like a LEAN one (`class X extends Indicator { readonly warmUpPeriod = 10; ... }`). Generic bases (`WindowIndicator<T>`, `IndicatorBase<T>`) are not globals: extend `Indicator`, `TradeBarIndicator` or `BarIndicator` and keep a `RollingWindow` in a field.
- **A JS field named like a virtual property of the base** (`private window = new RollingWindow(...)` in a class extending `Indicator`, whose `WindowBase.Window` is virtual) is taken as the override of that property, like any other JS member: `GetProperty` then fails to convert the field's value and says which JS member overrides which managed property and what to rename (`tests/strategies/fixtures/CustomIndicatorWorkbench.ts`, `JsShadowing`).

- **Abstract properties are accessors in the typings.** `IndicatorBase.IsReady` is abstract in C#, so the `.d.ts` declares it, and every override of it down the hierarchy, as `get isReady(): boolean;` (TypeScript refuses a property over an accessor and the reverse, in ambient declarations too): a JS subclass implements it with `get isReady() { ... }`, not with a field. Virtual properties stay properties (`warmUpPeriod: number` of `JsIndicator`), which a subclass overrides with a field or an accessor. The manifest carries `abstract` and `virtual` flags on properties.
- **Protected constructors are declared.** An abstract base (`Indicator`, `TradeBarIndicator`, `BaseData`, `AlphaModel`) used to get no constructor in the `.d.ts`, so `super(name)` did not type-check; the manifest now lists protected constructors (`protected: true`; every constructor of an abstract class counts as protected) and the typings declare them `protected constructor(...)`. A class with public constructors lists only those (TypeScript gives all overloads one accessibility). `ManagedType<T>` accepts a class with protected constructors through `{ readonly prototype: T }`.

Typing of overrides: in the `.d.ts`, the non-virtual overloads of a group that has a virtual one are **widened** (`update(time: Date | IBaseData, value: number)`); otherwise TS would not allow declaring a single signature `update(input: IBaseData)` in a subclass (the method must be compatible with all base overloads). Virtuality is computed over the whole hierarchy — `JsIndicator` seals `Update`, but the hook remains.

Not yet **supported**: duck typing of plain objects as interface implementations (`{ update(...) {} }` instead of a class); overriding members with `ref` parameters.

## Lazy iteration of managed enumerables

`for..of` over a managed object (`for (const tick of this.history(Tick, …))`) does not materialize the enumeration: the proxy takes `Interop.GetEnumerator(handle)` and pulls elements via `Interop.EnumeratorNext(enumerator, count)` — the first 64 one at a time, then in batches of up to 1024. So a `break` in the loop reads from the lazy pipeline exactly as much as C# does (`HistoryTickRegressionAlgorithm` expects `AlgorithmHistoryDataPoints == 9`, whereas materializing a day of SPY ticks is 2.7 million points and gigabytes of memory). On leaving the loop early, the generator calls `EnumeratorDispose` in `finally` (Dispose + releasing the handle). `py.list(x)`/`toArray()` still materialize in a single call (`Interop.ToArray`).

## Numeric value of a proxy

`valueOf()` of a managed proxy → `Interop.ToNumber(handle)`: `IConvertible` (boxed decimal/int) or `op_Implicit` to a number (`IndicatorBase → decimal`), otherwise the proxy itself is returned. So `emaFast > emaSlow` and `indicator * 2` work as in Python with its implicit `__float__`.

## Equality with primitives

`proxy.equals("?AAPL")`, `proxy.equals(3)` (and `py.eq`) go to `Interop.EqualsPlain(handle, value)`: `a.Equals(b)` (for `Symbol` a string is compared via the symbol cache), a number — via `IConvertible`, otherwise `op_Equality` with implicit conversions. Between two proxies — `Interop.Equals` as before.

## DynamicObject: arbitrary properties (Security)

`Security` inherits `DynamicObject` and stores user properties (`security.feeFactor = 0.00002`, read by the fee model). The type is marked `isDynamicObject` in `Interop.TypeInfo`; when a name is not a member of the type, the proxy calls `Interop.DynamicHas/DynamicGet` (read) and `Interop.DynamicSet` (write) — wrappers over `TryGetMember/TrySetMember` with simple name-based binders. The name is looked up in several spellings (as is, snake_case, camelCase, PascalCase): a Python algorithm writes `security.slow_ema`, the TS port reads `security.slowEma`, C# code — `Get<T>("SlowEma")`. A write goes to the already existing variant; a new property is stored in snake_case. JS values without a managed representation (`Map`, arrays, functions, plain objects) are stored as `JSObject` and returned as the same object. For the indexer (`security["fee_factor"]`) the proxy exposes `proxy[Symbol.for('quantlean.dynamic')]` → `{has, get, set}`, which the prelude uses (`py.getItem/setItem`). In the manifest such types are marked `dynamic`; in the d.ts the class has an index signature `[key: string]: any`. Custom data (`DynamicData`) is served by a separate branch (`hasProperty/getProperty/setProperty`), as before.

## Operators and date arrays

`Interop.Operator(handle, name, other, kind, reversed)` → `MemberResolver.BinaryOperator`: the static `op_Addition`/`op_Subtraction`/`op_Multiply`/`op_Division` of either operand type (including base types) with implicit argument conversions; the proxy provides a method `[Symbol.for('quantlean.operator')](name, other, reversed)`, which the prelude calls from `py.add/sub` for managed operands (`SecurityChanges + SecurityChanges`). A JS `Date` array is passed as `KIND_DATE_ARRAY = 9` (`Float64Array` of milliseconds → `DateTime[]`, UTC fields as wall-clock time) and converts to `DateTime[]`/`IEnumerable<DateTime>`/`params` (`dateRules.on([…])`, `universe.expiration([…])`). A string in place of a `Symbol`: `SymbolCache`, otherwise `Symbol.Create(ticker, Equity, USA)` (rather than `op_Implicit`, which outside the cache builds a symbol with an empty identifier).

## Protected members

The manifest (and the resolver) includes all protected instance members, not only virtual ones: pythonnet gives Python subclasses access to protected members of the base (`self.market_hours_database` in regression algorithms), and JS subclasses get the same through `protected` in the d.ts. The same applies to protected static members (`QCAlgorithm.DataProvider`) and protected fields. A property with a protected setter (`IndicatorBase.Name { get; protected set; }`) is writable in the resolver (`MemberResolver.VisibleSetter`): `this.name = "Jose"` in a `PythonIndicator` subclass works as in Python.

## Writing to a read-only member

If a managed member has no setter, the proxy's `set` trap, after a failed `Reflect.set`, defines an own property on the JS object (`Reflect.defineProperty(receiver, …)`): Python algorithms freely shadow instance attributes, and the TS port behaves the same instead of `TypeError: 'set' on proxy`.

## Delegates as functions

A managed delegate arriving in JS (`TimeInForce.GoodTilDate` — a static property of type `Func<DateTime, TimeInForce>`) is wrapped in a callable function with `HANDLE`/`TYPE_ID` (`wrapDelegate`): `TimeInForce.GoodTilDate(expiry)` → `Interop.InvokeDelegate(handle, args, kinds)` → `Marshal.TryConvert` against the `Invoke` parameters → `DynamicInvoke`. When passed back to C#, a function with `HANDLE` is encoded as a handle, not as a JS callback.

## Enum as a type argument

`isTypeRef` also accepts enum objects (frozen value objects with `TYPE_ID`), so `new (Lean.type("QuantConnect.Util.CircularQueue`1"))(OrderType, …)` closes the generic definition with an enum type; instances and delegates (with `HANDLE`) are not treated as type arguments.

## JSON

`JSON.stringify(managed)` calls the proxy's `toJSON` → `Interop.ToJson` (`JsonConvert.SerializeObject` with LEAN converters: `Symbol` → `{"value","id","permtick"}`); on a serialization error — the string representation. This gives the port `json.JsonConvert.serialize_object(...)` → `JSON.stringify(...)` with no format divergence from pythonnet.

## Static properties with a setter

`MarketOnCloseOrder.submissionTimeBuffer = timedelta(minutes=10)`: the lazy root of static members also intercepts `set` — it first defines the member on the class (`defineStaticMember`), then `Reflect.set` reaches `Interop.SetStatic`. Without the trap the assignment created a JS property on the class and never reached C# (the algorithm silently ran with the default buffer).

## Filter functions (JsFunction.Result)

A JS function bound to `Func<XFilterUniverse, XFilterUniverse>` (`setFilter(u => u.strikes(-2, 2))`) may return more than just a universe: `null`/`undefined` — the universe is left unfiltered (`OptionFilterReturnsNullRegressionAlgorithm`); an array of `Symbol` or of universe elements (`OptionUniverse` via `op_Implicit` to `Symbol`) — `universe.WhereContains(list)`. `Func1` delegates pass the first argument to `Result` so that it can be returned in these cases.

## Overload resolution: lessons

- Explicit type arguments of a generic method (`addData(Bitcoin, 'BTC', res)` → `AddData<Bitcoin>(string, Resolution?)`) count as exact matches (+10 each); otherwise the overload `AddData(Type, Symbol underlying, …)` won via the implicit `string → Symbol` (score 3), the algorithm got custom data "with an underlying asset", and seeding via `GetLastKnownPrices` returned nothing.
- An enum parameter given a number that is a defined member of the enumeration scores 9 (above `decimal` 8): `ema(symbol, 30, Resolution.Daily)` was binding to `EMA(Symbol, int, decimal smoothingFactor)` and produced garbage `-6.3e14` instead of `EMA(Symbol, int, Resolution?)`. A number outside the enumeration still scores 5.
- An optional parameter without a default value (`[Optional]`) receives `default(T)` rather than `Type.Missing`: otherwise the emitted subclass constructor received `System.Reflection.Missing` in place of `Nullable<double>`.
- `Interop.Equals` (`py.eq`, `equals()`) with operands of different types tries `op_Equality` with implicit conversions: `symbol == optionContract` is true in Python via `implicit operator Symbol(OptionContract)`.
- Methods with a `PyObject` parameter or result (`DynamicSecurityData.Get(Type)` → `PyObject`) are excluded from the candidates: they are Python wrappers, and `data.get(LinkedData)` must bind to `Get<T>()` with an explicit type argument.
- `out` parameters are accepted (`IsOut`, +1 to the score), `ref` are not.
- A JS function matches any delegate; when overloads tie, the one whose result is wider is preferred (`Func<Security, IEnumerable<BaseData>>` over `Func<Security, BaseData>`) so that a function returning an array does not bind to the scalar `FuncSecuritySeeder` overload.
- Overloads with a `PyObject` parameter in any shape are excluded, `PyObject[]` included: `CompositeRiskManagementModel(params PyObject[])` tied with `(params IRiskManagementModel[])` for an array argument (found by the overload matrix).
- A JS array converts to `HashSet<T>`, `ISet<T>` and `IReadOnlySet<T>` as well (`BaseDataCollection(..., HashSet<Symbol> filteredContracts)`; found by the overload matrix, the call was unbound).
- A JS function's delegate result ranks `object`, `IEnumerable<T>` (T not `string`) and `Nullable<T>` as wide (7) and everything else, `IEnumerable<string>` included, as narrow (6): `EqualWeightingPortfolioConstructionModel(dt => …)` binds `Func<DateTime, DateTime?>` (the function may return null), `addUniverse(name, settings, fn)` binds the `IEnumerable<Symbol>` selector, whose elements strings also convert to, rather than the `IEnumerable<string>` one (found by the overload matrix).
- A handler of market data (`Action<TradeBar>` / `Action<QuoteBar>`, which a JS function also fits equally) is scored by the subscription of the Symbol argument (`GenericInference.SubscriptionBarType`, the ticker is looked up in `SymbolCache` when the caller passed a string): the exact bar type +2, a type that cannot take the bars −3. Without it `consolidate("EURUSD", Resolution.Daily, handler)` bound the first overload, `Action<TradeBar>`, and LEAN rejected it for the quote subscription (found by `DataConsolidationAlgorithm` of the native-reference set, [08-parity-corpus.md](08-parity-corpus.md)).

## Overload matrix (`scripts/overload-matrix.mjs`, `tests/bridge/overloads.test.mjs`)

A JS argument carries less type information than a C# one: every number is a `double`, a function fits every delegate, `null` fits every reference type, a string also makes a `Symbol`, an array fits every sequence type. `scripts/overload-matrix.mjs` maps every parameter of every overload in `api-manifest.json` to the kind a JS value presents (`number`, `number(enum)`, `string`, `string|Symbol`, `boolean`, `date`, `timespan`, `type`, `function`, `sequence`, `object`, `proxy:<type>`, `generic:<T>`), and lists the groups whose overloads coincide at some arity (`tests/bridge/overload-matrix.json`, committed; the test fails when the manifest gives a different matrix). `tests/bridge/fixtures/OverloadMatrixAlgorithm.ts` runs inside the engine with a `TradeBar` and a `QuoteBar` subscription, builds sample arguments for every group (an integral and a fractional number, a `Symbol` and a ticker, a defined enum value, an array of the element type the overloads name, a few proxies the algorithm can produce, `null` for the rest) and asks `bridge.bind(target, member, args, { strict: true })` — a dry run of `MemberResolver.TryBind` through `Interop.Bind` that returns the bound signature without calling it. The outcomes (bound signature, tie, unbound, error) are compared with `tests/bridge/overload-bindings.json`; `QC_UPDATE_BINDINGS=1` rewrites it, `QC_OVERLOADS=QCAlgorithm.Consolidate` narrows the probe. A changed scoring rule shows up as a changed binding, a new overload group as a new line, so the file is the reviewed record of what the bridge binds.

Ties the rules cannot break are inherent in the call and stay in the file as `TIE:` lines — the first declared overload is taken: an enum value for two enum parameters with the same numbers (`OptionPositionCollection.Slice(0)`: `OptionRight` or `PositionSide`), `null` where two overloads take different reference types, an empty array for two sequence types with different elements, a function for two delegates that differ only in the parameter the JS function receives (`QLOptionPriceModel(fn)`: `Func<GeneralizedBlackScholesProcess, IPricingEngine>` or `Func<Symbol, GeneralizedBlackScholesProcess, IPricingEngine>`). A strategy that needs the other overload passes a typed value (`TimeSpan.fromMinutes`, a `Symbol`, an array with an element) or runs under `QC_BRIDGE_STRICT=1` to see every such call fail loudly.
