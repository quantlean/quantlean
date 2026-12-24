# Мост JS ↔ C# (фаза 3)

Код: C# — `lean/Lean.Node/Bridge/` (`ObjectRegistry`, `TypeRegistry`, `Marshal`, `MemberResolver`, `GenericInference`, `JsFunction`, `Interop`, `Host`), `lean/Lean.Node/Wrappers/AlgorithmJsWrapper.cs`; JS — `lib/bridge/index.mjs` (прокси), `lib/bridge/globals.mjs` (глобалы), `lib/engine/algorithm-loader.mjs` (загрузка модуля стратегии).

## Принцип

JS никогда не держит managed-объект — только целочисленный handle (`ObjectRegistry`, таблица со свободным списком, дедупликация по ссылке) и id типа (`TypeRegistry`). На каждый managed-тип JS лениво строит **прокси-класс** (`classFor(typeId)`), наследование повторяет C#-иерархию (`TradeBar → Bar → BaseData → Managed`). Члены прокси определяются при первом обращении: `Proxy`-ловушка в корне цепочки прототипов спрашивает `Interop.MemberKind(typeId, name)` и **определяет** метод/аксессор на прототипе класса — дальше это обычный поиск по прототипу без ловушек. Статические члены — так же через цепочку прототипов самого конструктора (`TimeSpan.fromMinutes`, `QCSymbol.create`, `Market.USA`). Enum'ы — замороженные объекты имя↔значение (`Resolution.Minute === 2`).

Поэтому **генератор не нужен для работы** — любой публичный член любого типа LEAN доступен из JS сразу. Генератор (фаза 4) даёт только типы `.d.ts` для `tsc`.

## Протокол (Marshal.cs ↔ index.mjs)

JS → C#: `Interop.Call(handle, name, values[], kinds[])`. `values` маршалится рантаймом как `JSType.Any` (number→double, string, bool, `Date`→`DateTime`, typed arrays→массивы, объект→`JSObject`), `kinds[i]` говорит, как трактовать `values[i]`:

| kind | значение | C# |
|---|---|---|
| 0 plain | примитив, `Date`, typed array, `null` | как есть (`Date` → `DateTime` c Kind=Unspecified, UTC-поля = wall clock LEAN) |
| 1 handle | число | объект из `ObjectRegistry` |
| 2 type | число | `Type` из `TypeRegistry` (класс-прокси передан как значение: `history(TradeBar, …)`) |
| 3 handle array | `Int32Array` handle'ов | `HandleArray` → конвертируется в `T[]`/`IEnumerable<T>`/`List<T>` |
| 4 string array | JSON | `string[]` |
| 5 undefined | — | `Missing` → параметр по умолчанию |
| 6 function | id в реестре колбэков | `JsFunctionRef` → делегат любой сигнатуры до 6 параметров (`JsFunction`) |
| 7 entries | JSON пар `[key, value]` (`Map` или plain-object; скаляры как есть, handle `{$h}`, тип `{$t}`, дата `{$d}`, вложенные `{$entries}`) | `JsEntries` → `Dictionary<K,V>` для параметра `Dictionary`/`IDictionary`/`IReadOnlyDictionary`/`IEnumerable<KeyValuePair>`/`object`: `setParameters({...})`, `defaultMarkets = new Map(...)` |
| 8 duck | `JSObject` экземпляра обычного JS-класса (не наследника managed-типа) | `JsDuck` → `JsSubclass.Implement(target, js)`: эмитится реализация интерфейса (или абстрактного класса с пустым конструктором), каждый член переадресуется JS-объекту — pythonnet-подобная duck-типизация `setSettlementModel(new CustomSettlementModel())` |

Функции нельзя передать как `JSObject` в `Any`-массиве (рантайм бросает «JSObject proxy is not supported for function»), поэтому они живут в JS-реестре и передаются по id; C# зовёт `[JSImport] invokeCallback(id, args)`.

C# → JS (`Marshal.Encode`): числа всех типов и `decimal` → `double`; enum → число; `DateTime` → `Date` (UTC-поля = локальное время алгоритма); `string`, `bool`, `byte[]`, `double[]`, `string[]` — как есть; `Type` → `Int32Array [3, typeId]`; **любой другой объект** → `Int32Array [1, handle, typeId]`; перечисления объектов (`ToArray`) → `Int32Array [2, h0, t0, h1, t1, …]`. JS декодирует тег по первому элементу.

Хуки и колбэки C# → JS: `[JSImport] invokeMember(instance, "onData", args)` / `invokeCallback(id, args)` с уже закодированными аргументами; результат декодируется `Marshal.DecodeJsResult`. Те же формы работают и на обратном пути (результат JS → C#): `Map`/plain-object приходит как `{ $entries: json }`, экземпляр JS-класса — `{ $duck: obj }`, смешанный массив — `{ $tuple: json }`. Duck-объект, вернувшийся из C# в JS (`security.settlementModel`), декодируется в исходный JS-объект, а не в прокси его managed-обёртки (`JsSubclass.TryGetDuckJs`).

### `out`- и `ref`-параметры

Метод с `out`-параметрами (`CanSubmitOrder(security, order, out BrokerageMessageEvent message)`) ведёт себя как в pythonnet: вызов из JS возвращает массив `[result, out1, …]` (для `void` — только `out`'ы), сам параметр — заглушка (`null`). Переопределение в JS-подклассе получает `null` на месте `out`-параметра и **обязано** вернуть такой же массив (`return [false, message]`, как `return False, message` в Python): эмитированный код раскладывает его по `out`-ссылкам (`JsSubclass.InvokeTuple`). `ref`-параметры по-прежнему не поддерживаются. В манифесте параметр помечен `out: true`, в d.ts тип возврата — кортеж `[boolean, BrokerageMessageEvent | null]`. `ref`-параметры (`QuoteBarConsolidator.AggregateBar(ref QuoteBar workingBar, QuoteBar data)`) — так же, но значение *передаётся*: `[this.pending] = this.aggregateBar(this.pending, data)`; в `.d.ts` метод возвращает `[QuoteBar]`. Переопределять члены с `ref` из JS по-прежнему нельзя (эмиссия их пропускает).

## Разрешение членов (MemberResolver)

- Имя: `camelCase → PascalCase` (`setHoldings → SetHoldings`), также принимается исходное имя. Алиасы: `has → ContainsKey/Contains`, `length/size → Count/Length`, `toString`, `equals`; `get(key)`/`set(key, v)` → индексатор (если первый аргумент не класс-тип — тогда это generic `Get<T>`).
- Перегрузки: все кандидаты с подходящей арностью (учитываются параметры по умолчанию и `params`), каждому аргументу — оценка конверсии (`Marshal.TryConvert`): точное соответствие 10, double→double 9, →decimal 8, →int 7, →enum 5, `op_Implicit/op_Explicit` (например `string → Symbol`) 3, `object` 2, `null` 1. Побеждает максимальная сумма; перегрузки с `PyObject`/`ref`/`out` исключаются. Результаты поиска членов кэшируются по `(Type, имя, static)`.
- Generic-методы: явные типы-аргументы первыми параметрами (`history(TradeBar, symbol, 10)`, `addData(MyData, "BTC")`) или вывод (`GenericInference`): унификация типов параметров с runtime-типами аргументов (`IndicatorBase<T>` ← `SimpleMovingAverage`), а для `T : IBaseData` с JS-функцией-обработчиком (`consolidate(symbol, period, handler)`) — тип подписки символа по правилу PyObject-перегрузок LEAN: `TradeBar`/`QuoteBar` сохраняются, иначе `BaseData`.
- События: `obj.someEvent.add(fn)`; присваивание свойства `obj.prop = v` → сеттер с конверсией.
- Диагностика: `QC_BRIDGE_TRACE=1` (воркер зовёт `Interop.SetTrace(true)`) пишет в лог каждую отвергнутую перегрузку с причиной.

## AlgorithmJsWrapper

Генерируется скриптом `scripts/gen-algorithm-js-wrapper.py` из `AlgorithmPythonWrapper.cs` (1343 строки): делегирующие члены `IAlgorithm` берутся дословно, конструктор и 20 хуков переписаны. При создании обёртка спрашивает у хоста (`hasMember`), какие хуки определены в JS-классе **самом** (цепочка прототипов до прокси-прототипа), и зовёт их через JS; остальные идут в managed-базу. `onEndOfDay` различается по `fn.length` (0 → без символа, 1 → с символом) — как в Python по числу аргументов.

Движок LEAN в 4 местах приводил `IAlgorithm` к `AlgorithmPythonWrapper` (`BrokerageTransactionHandler`, `BacktestingResultHandler`, `BaseRealTimeHandler`, `Engine.Dispose`). Патч вводит интерфейс `QuantConnect.Algorithm.IAlgorithmWrapper` (`BaseAlgorithm`, `SignalExport`, `Execution`, `IsOnEndOfDay*Implemented`, `IDisposable`), который реализуют обе обёртки — см. 04-lean-patches.md.

## Создание стратегии

`class MyAlgo extends QCAlgorithm` — конструктор прокси-класса сразу создаёт managed `QCAlgorithm` (`Interop.Construct`) и запоминает handle в `this[HANDLE]`. Загрузчик (`bindJsAlgorithm`) импортирует модуль (Node 22 сам снимает типы TS — «erasable syntax only»: без `enum`, `namespace`, parameter properties), выбирает класс (`default` → единственный наследник `QCAlgorithm` → по имени), создаёт экземпляр и регистрирует его `Interop.CreateAlgorithm(instance, handle)` → `NodeSetupHandler.AlgorithmFactory` вернёт `AlgorithmJsWrapper`.

## Исключения

- C# → JS: исключение в `Interop.*` приходит как JS `Error` (`ManagedError`) с `message` и `managed_stack`; прокси его не ловят.
- JS → C#: ошибка в хуке/колбэке → `JSException` с сообщением и JS-стеком → LEAN помечает `RuntimeError` (тест `tests/bridge/bridge.test.mjs`). Если из JS выброшен **прокси managed-исключения** (`throw new RegressionTestException("…")`), хост перед пробросом регистрирует его (`Interop.SetPendingException`), а `Marshal.GuardJsCall` на C#-стороне перебрасывает оригинальный объект.

## Время жизни объектов

JS держит `Map<handle, WeakRef<proxy>>`; `bridge.collect()` включает `--expose-gc` на лету (`v8.setFlagsFromString` + `vm.runInNewContext('gc')`), вызывает `gc()` и освобождает handle'ы, чьи `WeakRef` опустели (`Interop.Release`), когда с прошлого прохода создано ≥ 5000 прокси (`collectEvery`). Один и тот же managed-объект (по ссылке) всегда получает один handle и один прокси, пока прокси жив.

**Почему движок идёт шагами ([ADR-25](02-architecture-decisions.md)).** V8 держит цель каждого `WeakRef`, созданного или разыменованного в текущей job, до конца этой job (KeepDuringJob/ClearKeptObjects) — внутри одной синхронной job `gc()` не освобождает ни одного прокси, а `FinalizationRegistry` тоже срабатывает только между job. Поэтому бэктест, как и live, выполняется шагами: `BacktestStart()` запускает движок до первой паузы, `BacktestStep()` — следующую порцию; паузу даёт `NodeBacktestSynchronizer` (`Providers/`), который каждые `backtest-step-slices` срезов (по умолчанию 2000, ключ `lean.json`) отдаёт `null`-срез, и цикл `AlgorithmManager` паркуется на `WaitForDataAsync` — тот же механизм, что у live-гейта. Хост (`lib/engine/job.mjs`) между шагами делает `setImmediate` (граница job) и `bridge.collect()`; `LiveDriver.step` зовёт `collect()` после каждого `LiveStep`. Удержанные стратегией прокси (символы, индикаторы, сохранённый бар) живы, пока на них есть ссылка; до этого все прокси бэктеста жили до его конца, и тиковый `RegressionAlgorithm` (2,7 млн срезов) исчерпывал память.

## Имена в TS

Глобалы ставит `installGlobals`: все публичные типы сборок `QuantConnect.*` по короткому имени с приоритетом пространств имён (`QuantConnect` → `.Algorithm` → `.Data` → `.Data.Market` → … см. список в `globals.mjs`), плюс `System.TimeSpan/DateTime/Guid/Math/DayOfWeek`; объект `Lean` — те же имена, `Lean.type('Full.Name')` — любой тип. Коллизия с JS: managed `Symbol` доступен как **`QCSymbol`** (и `Lean.Symbol`). Дополнения к таблице переноса PLAN.md §8:

| Python | TypeScript |
|---|---|
| `Symbol.create("SPY", SecurityType.EQUITY, Market.USA)` | `QCSymbol.create('SPY', SecurityType.Equity, Market.USA)` |
| `self.time.time() != time(9, 30)` | `this.time.getUTCHours() !== 9 \|\| this.time.getUTCMinutes() !== 30` (поля UTC = локальное время алгоритма) |
| `isinstance(bar, QuoteBar)` / `type(bar) == QuoteBar` | `bar instanceof QuoteBar` (прокси-классы наследуют как C#) |
| `consolidator.data_consolidated += self.handler` | `consolidator.dataConsolidated.add((s, bar) => …)` |
| `raise RegressionTestException("…")` | `throw new RegressionTestException('…')` (или любой JS `Error`) |
| `order_event.status == OrderStatus.FILLED` | `orderEvent.status === OrderStatus.Filled` (enum'ы — числа) |
| `FuncSecuritySeeder(self.get_last_known_prices)` | `new FuncSecuritySeeder((s: Security) => this.getLastKnownPrices(s))` |
| `coin["High"] = float(data[2])` (PythonData) | `coin.high = Number(data[2])` (`declare high: number` в классе `extends JsData`) |
| `datetime.strptime(data[1], "%Y-%m-%d")` | `new Date(Date.UTC(y, m - 1, d))` (поля UTC = время данных) |

### Вложенные типы и protected-члены

Публичные вложенные типы (`Futures.Indices`, `Futures.Metals`, `OptionPriceModels.QuantLib`) — статические члены объявляющего типа: `MemberResolver.MemberKind` возвращает `"type"`, `Interop.NestedType(typeId, name)` даёт id вложенного типа, прокси ставит на класс геттер, возвращающий класс вложенного типа; глобалами они не становятся (в d.ts — `Futures_Indices`, доступ `Futures.Indices.SP500EMINI`). Protected (`IsFamily`) члены видны резолверу — JS-подкласс может вызвать `super.shouldEmitInsight(...)` и движок вызывает его переопределение; private/internal члены, поля и события остаются недоступны.

## JS-подклассы managed-типов (JsSubclass.cs)

`class X extends ManagedType` для любого не-sealed типа (кроме `QCAlgorithm`, который идёт через `AlgorithmJsWrapper`) получает **настоящий managed-подкласс**, собранный в рантайме через `System.Reflection.Emit` (`Bridge/JsSubclass.cs`; пробы `TestReflectionEmit`/`TestEmitOverride` показали, что в browser-wasm работают и `TypeBuilder`, и тела методов через `ILGenerator`). Поэтому движок видит обычный C#-объект: `Activator.CreateInstance`, `Clone()`, `GetBaseDataInstance()`, `SecurityIdentifier.TypeMapping` — всё работает без специальных обёрток.

- **Имя типа** — `QuantConnect.Node.Js.<ИмяJSКласса>` (без суффиксов: LEAN кладёт `Type.Name` в символ кастомных данных — `BTC.Bitcoin` — и в `TypeMapping`; суффикс `_2` получает только второй *другой* JS-класс с тем же именем).
- **Переопределение**: для каждого виртуального метода/свойства базы эмитируется override, который спрашивает `Host.HasMember(js, name)` (собственные свойства JS-объекта и его прототипов до прокси-прототипа managed-типа) и либо вызывает JS-метод (`Host.InvokeMember`), либо `call base`; абстрактный член без JS-реализации → `NotImplementedException` с понятным текстом. Перегрузки различаются арностью (`Host.MemberArity`). `super.x()` из JS не зацикливается: `Interop.Call/Get/Set` ставят маркер `EnterBaseCall(target, member)`, и override при нём идёт в базу.
- **Пропускаются**: `Equals/GetHashCode/Finalize/MemberwiseClone`, generic-методы, byref-параметры, `[Obsolete]`-перегрузки и перегрузки с `TextReader/Stream` (иначе эмитированный `Reader(config, StreamReader, …)` заставлял `ImplementsStreamReader()` выбрать потоковый путь, и JS получал `StreamReader` вместо строки — `line.trim is not a function` на каждой строке файла).
- **Экземпляры, созданные из C#** (`Clone`, `Reader`, `Activator`): конструктор эмитированного типа зовёт `JsSubclass.OnConstructed`, который через `Host.CreateInstance(classId, handle)` создаёт JS-двойник (`new cls()` с `pendingAdopt`), так что JS-методы видят `this` своего класса. Один managed-объект ↔ один JS-объект (как и для обычных прокси).
- **Передача в API**: `encodeArgs` отдаёт пользовательский класс как `KIND_TYPE` с id эмитированного типа, поэтому `addData(Bitcoin, 'BTC')`, `history(Bitcoin, …)`, `slice.get(Bitcoin)` работают с ним как с C#-типом.
- **DynamicData**: для наследников (в т.ч. `JsData`) неизвестные свойства прокси (`coin.high = 1`) идут в `setProperty/getProperty` managed-объекта — они переживают `Clone()` и fill-forward (аналог `coin["High"]` в PythonData).

Базовые классы для частых случаев — `Api/JsBases.cs` (пространство `QuantConnect.Node`, глобалы):

| Python | TypeScript | Замечания |
|---|---|---|
| `class Bitcoin(PythonData)` + `get_source`, `reader` | `class Bitcoin extends JsData` + `getSource`, `reader` | `EndTime` независим от `Time` (как в PythonData); динамические поля — `declare high: number` |
| `class CSMA(PythonIndicator)` + `update(input) -> bool`, `self.value`, `self.warm_up_period` | `class CSMA extends JsIndicator` + `update(input: IBaseData): boolean`, `this.value`, `this.warmUpPeriod` | `JsIndicator` запечатывает `Update(IBaseData)` ради учёта `Samples/Current/Updated`; `update` из JS — это хук `ComputeNextValue`; `isReady` — возврат `update` или поле `isReady` |
| `class Model(AlphaModel)` + `update(algorithm, data)` | `class Model extends AlphaModel` + `update(algorithm, data): Insight[]` | виртуальные методы в `.d.ts` возвращают `Iterable<T>`, чтобы можно было вернуть массив |
| `class C(PythonConsolidator)` + `update`, `scan`, `self.working_data`, `self.on_data_consolidated(self, bar)` | `class C extends JsConsolidator` + `update(data)`, `scan(time)`, `this.workingData`, `this.onDataConsolidated(bar)` | `inputType`/`outputType` присваиваются типом (`this.inputType = QuoteBar`); `consolidated` ставится после события, окно (`current`, `previous`, `window.count`) — до; ADR-18 |
| `class D(QuoteBarConsolidator)` + `update`/`scan` + `self.aggregate_bar(bar, data)` | `class D extends QuoteBarConsolidator` + `[this.pending] = this.aggregateBar(this.pending, data)`, `this.onDataConsolidated(bar)` | protected-члены доступны; `ref`-параметр возвращается в кортеже |

Типизация переопределений: в `.d.ts` невиртуальные перегрузки группы, где есть виртуальная, **расширяются** (`update(time: Date | IBaseData, value: number)`), иначе TS не позволил бы объявить в подклассе одну сигнатуру `update(input: IBaseData)` (метод должен подходить под все перегрузки базы). Виртуальность считается по всей иерархии — `JsIndicator` запечатывает `Update`, но хук остаётся.

Пока **не поддержано**: duck-typing plain-объектов как реализаций интерфейсов (`{ update(...) {} }` вместо класса); переопределение членов с `ref`-параметрами.

## Ленивая итерация managed-перечислений

`for..of` по managed-объекту (`for (const tick of this.history(Tick, …))`) не материализует перечисление: прокси берёт `Interop.GetEnumerator(handle)` и тянет элементы через `Interop.EnumeratorNext(enumerator, count)` — первые 64 по одному, дальше пакетами до 1024. Так `break` в цикле читает из ленивого конвейера ровно столько, сколько C# (`HistoryTickRegressionAlgorithm` ждёт `AlgorithmHistoryDataPoints == 9`, а материализация дня тиков SPY — 2,7 млн точек и гигабайты памяти). При выходе из цикла до конца генератор в `finally` вызывает `EnumeratorDispose` (Dispose + освобождение handle). `py.list(x)`/`toArray()` по-прежнему материализуют за один вызов (`Interop.ToArray`).

## Числовое значение прокси

`valueOf()` managed-прокси → `Interop.ToNumber(handle)`: `IConvertible` (decimal/int в боксе) или `op_Implicit` в число (`IndicatorBase → decimal`), иначе возвращается сам прокси. Поэтому `emaFast > emaSlow` и `indicator * 2` работают как в Python с его неявным `__float__`.

## Равенство с примитивами

`proxy.equals("?AAPL")`, `proxy.equals(3)` (и `py.eq`) идут в `Interop.EqualsPlain(handle, value)`: `a.Equals(b)` (у `Symbol` строка сравнивается через кэш символов), число — через `IConvertible`, иначе `op_Equality` с неявными преобразованиями. Между двумя прокси — `Interop.Equals` как прежде.

## DynamicObject: произвольные свойства (Security)

`Security` наследует `DynamicObject` и хранит пользовательские свойства (`security.feeFactor = 0.00002`, читает модель комиссий). Тип в `Interop.TypeInfo` помечен `isDynamicObject`; когда имя не является членом типа, прокси зовёт `Interop.DynamicHas/DynamicGet` (чтение) и `Interop.DynamicSet` (запись) — обёртки над `TryGetMember/TrySetMember` с простыми биндерами по имени. Имя ищется в нескольких написаниях (как есть, snake_case, camelCase, PascalCase): Python-алгоритм пишет `security.slow_ema`, TS-порт читает `security.slowEma`, C#-код — `Get<T>("SlowEma")`. Запись идёт в уже существующий вариант, новое свойство сохраняется в snake_case. JS-значения без managed-представления (`Map`, массивы, функции, простые объекты) хранятся как `JSObject` и возвращаются тем же объектом. Для индексатора (`security["fee_factor"]`) прокси отдаёт `proxy[Symbol.for('quantlean.dynamic')]` → `{has, get, set}`, которым пользуется прелюдия (`py.getItem/setItem`). В манифесте такие типы помечены `dynamic`, в d.ts у класса индексная сигнатура `[key: string]: any`. Кастомные данные (`DynamicData`) обслуживаются отдельной веткой (`hasProperty/getProperty/setProperty`), как раньше.

## Операторы и массивы дат

`Interop.Operator(handle, name, other, kind, reversed)` → `MemberResolver.BinaryOperator`: статический `op_Addition`/`op_Subtraction`/`op_Multiply`/`op_Division` любого из типов операндов (с базовыми типами) с неявными конверсиями аргументов; прокси даёт метод `[Symbol.for('quantlean.operator')](name, other, reversed)`, прелюдия вызывает его из `py.add/sub` для managed-операндов (`SecurityChanges + SecurityChanges`). Массив JS `Date` передаётся как `KIND_DATE_ARRAY = 9` (`Float64Array` миллисекунд → `DateTime[]`, UTC-поля как настенное время), конвертируется в `DateTime[]`/`IEnumerable<DateTime>`/`params` (`dateRules.on([…])`, `universe.expiration([…])`). Строка на месте `Symbol`: `SymbolCache`, иначе `Symbol.Create(ticker, Equity, USA)` (а не `op_Implicit`, который вне кэша строит символ с пустым идентификатором).

## Protected-члены

В манифест (и в резолвер) входят все protected instance-члены, не только virtual: pythonnet даёт Python-наследникам доступ к protected-членам базы (`self.market_hours_database` в регрессионных алгоритмах), JS-наследники получают то же через `protected` в d.ts. То же для protected static членов (`QCAlgorithm.DataProvider`) и protected полей. Свойство с protected-сеттером (`IndicatorBase.Name { get; protected set; }`) в резолвере — записываемое (`MemberResolver.VisibleSetter`): `this.name = "Jose"` в наследнике `PythonIndicator` работает как в Python.

## Запись в read-only член

Если у managed-члена нет сеттера, `set`-ловушка прокси после неудачного `Reflect.set` определяет собственное свойство на JS-объекте (`Reflect.defineProperty(receiver, …)`): Python-алгоритмы свободно затеняют атрибуты экземпляра, и TS-порт ведёт себя так же вместо `TypeError: 'set' on proxy`.

## Делегаты как функции

Managed-делегат, пришедший в JS (`TimeInForce.GoodTilDate` — статическое свойство типа `Func<DateTime, TimeInForce>`), оборачивается в вызываемую функцию с `HANDLE`/`TYPE_ID` (`wrapDelegate`): `TimeInForce.GoodTilDate(expiry)` → `Interop.InvokeDelegate(handle, args, kinds)` → `Marshal.TryConvert` по параметрам `Invoke` → `DynamicInvoke`. При передаче назад в C# функция с `HANDLE` кодируется как handle, а не как JS-callback.

## Enum как type-аргумент

`isTypeRef` принимает и enum-объекты (замороженные объекты значений с `TYPE_ID`), поэтому `new (Lean.type("QuantConnect.Util.CircularQueue`1"))(OrderType, …)` закрывает generic-определение enum-типом; экземпляры и делегаты (с `HANDLE`) type-аргументами не считаются.

## JSON

`JSON.stringify(managed)` зовёт `toJSON` прокси → `Interop.ToJson` (`JsonConvert.SerializeObject` с конвертерами LEAN: `Symbol` → `{"value","id","permtick"}`); при ошибке сериализации — строковое представление. Это даёт порту `json.JsonConvert.serialize_object(...)` → `JSON.stringify(...)` без расхождения формата с pythonnet.

## Статические свойства с сеттером

`MarketOnCloseOrder.submissionTimeBuffer = timedelta(minutes=10)`: ленивый корень статических членов перехватывает и `set` — сначала определяет член на классе (`defineStaticMember`), затем `Reflect.set` доходит до `Interop.SetStatic`. Без ловушки присваивание создавало JS-свойство на классе и до C# не доходило (алгоритм молча работал с буфером по умолчанию).

## Функции-фильтры (JsFunction.Result)

Функция JS, привязанная к `Func<XFilterUniverse, XFilterUniverse>` (`setFilter(u => u.strikes(-2, 2))`), может вернуть не только вселенную: `null`/`undefined` — вселенная остаётся без фильтра (`OptionFilterReturnsNullRegressionAlgorithm`), массив `Symbol` или элементов вселенной (`OptionUniverse` через `op_Implicit` в `Symbol`) — `universe.WhereContains(list)`. Делегаты `Func1` передают первый аргумент в `Result`, чтобы вернуть его в этих случаях.

## Разрешение перегрузок: уроки

- Явные type-аргументы generic-метода (`addData(Bitcoin, 'BTC', res)` → `AddData<Bitcoin>(string, Resolution?)`) засчитываются как точные совпадения (+10 каждый), иначе побеждала перегрузка `AddData(Type, Symbol underlying, …)` через неявное `string → Symbol` (оценка 3), а алгоритм получал кастомные данные «с базовым активом» и сидирование через `GetLastKnownPrices` возвращало пусто.
- Enum-параметр, которому передано число — определённый член перечисления, оценивается 9 (выше `decimal` 8): `ema(symbol, 30, Resolution.Daily)` привязывался к `EMA(Symbol, int, decimal smoothingFactor)` и давал мусор `-6.3e14` вместо `EMA(Symbol, int, Resolution?)`. Число вне перечисления по-прежнему 5.
- Необязательный параметр без значения по умолчанию (`[Optional]`) получает `default(T)`, а не `Type.Missing`: иначе эмитированный конструктор подкласса получал `System.Reflection.Missing` на месте `Nullable<double>`.
- `Interop.Equals` (`py.eq`, `equals()`) при разных типах операндов пробует `op_Equality` с неявными преобразованиями: `symbol == optionContract` в Python истинно через `implicit operator Symbol(OptionContract)`.
- Методы с параметром или результатом `PyObject` (`DynamicSecurityData.Get(Type)` → `PyObject`) исключаются из кандидатов: это Python-обёртки, а `data.get(LinkedData)` должен привязаться к `Get<T>()` с явным type-аргументом.
- `out`-параметры принимаются (`IsOut`, +1 к оценке), `ref` — нет.
- JS-функция подходит любому делегату; при равенстве перегрузок предпочитается та, чей результат шире (`Func<Security, IEnumerable<BaseData>>` над `Func<Security, BaseData>`), чтобы функция, возвращающая массив, не привязалась к скалярной перегрузке `FuncSecuritySeeder`.
