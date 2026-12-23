# Корпус паритета Python → TypeScript (фаза 6)

Цель фазы: каждый регрессионный алгоритм LEAN, у которого есть Python-версия (`Languages` содержит `Language.Python`) и который можно гнать локально, получает порт на TypeScript в `tests/parity/<Name>/main.ts` и проходит `tests/regression/typescript.test.mjs` со статистикой из `Algorithm.CSharp/<Name>.cs` (см. [03-testing.md](03-testing.md)).

## Объём

Из каталога `tests/regression/catalog.json` (768 алгоритмов C#) пара «`.cs` + `.py`» и `CanRunLocally` есть у **344**; 324 из них не используют numpy/pandas и портируются по таблице переноса. Первые 8 портов (фазы 3–4) сделаны руками; дальше корпус строится конвейером «черновик → tsc → прогон → правка».

Пакеты (batch) — по размеру: batch 1 = 45 самых коротких алгоритмов (≤70 строк Python, ≤120k точек данных); список — в [05-worklog.md](05-worklog.md).

## Конвейер

1. **Черновик**: `python3 scripts/py2ts.py Name [Name...] [--force] [--stdout]`. Транслятор (на `ast` стандартной библиотеки, без зависимостей) пишет `tests/parity/<Name>/main.ts`; базы, импортируемые из других файлов `Algorithm.Python` (например `BaseFrameworkRegressionAlgorithm`), — в `tests/parity/_lib/<Name>.ts`, а зависимые регрессионные алгоритмы портируются рекурсивно в свои папки. Всё, что перевести нельзя, помечается `/* TODO(py2ts): … */` и перечисляется в stderr; в начале файла — `// TODO(py2ts) items: N`.
2. **Типы**: `node_modules/.bin/tsc -p tsconfig.json` — корневой `tsconfig.json` включает `tests/parity/**`, поэтому все порты проверяются `types/globals.d.ts` в strict-режиме. Ошибка tsc — это либо ошибка перевода (чинится в трансляторе, не в файле), либо дыра в ApiGen/мосте (чинится в C#/генераторе, см. ниже).
3. **Прогон**: `QC_REGRESSION=Name1,Name2 node_modules/.bin/vitest run tests/regression/typescript.test.mjs` (`QC_JOBS=N`, `QC_BRIDGE_TRACE=1` для перегрузок). Расхождение статистики → разбор по `tests/.runs/typescript/<Name>/` (лог движка, результат, verdict).
4. **Правка**: системная причина → транслятор/мост/ApiGen и перегенерация `--force`; локальная особенность алгоритма → ручная правка `main.ts` (после неё файл больше не перегенерируется: `--force` перезапишет руками правленное, поэтому ручные правки фиксируются коммитом и в [05-worklog.md](05-worklog.md)).
5. Невоспроизводимое на платформе (нет numpy/pandas, нет сети) → `tests/regression/known-failures.json` (`TypeScript`) с причиной; такие тесты помечаются `[known: …]` и пропускаются без `QC_INCLUDE_KNOWN=1`.

## Что делает транслятор (`scripts/py2ts.py`)

- **Имена API** — по `api-manifest.json`: для типа-владельца (`QCAlgorithm`, база класса, тип аннотации) собираются члены всех предков с теми же правилами именования, что в `scripts/lib/emit-dts.mjs` (camelCase; статические get-only свойства и `static readonly` поля сохраняют имена C#: `Market.USA`, `Field.Close`; значения enum — как в C#: `Resolution.Minute`). `snake_case` Python нормализуется (`set_holdings` → `setHoldings`, `EMA` → `ema`); когда владелец неизвестен — берётся самое частое имя в манифесте для этого нормализованного ключа.
- **Keyword-аргументы → позиционные**: из перегрузок владельца выбирается та, чьи обязательные параметры покрыты (точное совпадение по числу обязательных — первым, иначе самая короткая); пропуски заполняются `undefined`, хвостовые `undefined` отбрасываются. Для методов, определённых в самом Python-модуле (и в его импортах из `Algorithm.Python`), сигнатура берётся из `def`. Pandas-only аргументы (`flatten=`) отбрасываются с пометкой в stderr.
- **Классы**: `self.x` → `this.x`; поля, которых нет в API владельца, объявляются `declare x: any;`; атрибуты уровня класса, которые никогда не присваиваются через `self`, становятся `static` (обращение `ClassName.attr`, в т.ч. из подклассов). Поля с префиксом `_` всегда объявляются свои, даже если совпали с членом API по нормализованному имени (`self._symbol` ≠ `Symbol`). Переопределения известных колбэков получают типы из `OVERRIDE_TYPES` (`onData(data: Slice)` …) и дополняются опциональными параметрами до самой длинной перегрузки базы (TS требует совместимости с каждой). `Base.method(self, …)` → `super.method(…)`.
- **Python-рантайм** — `tests/parity/_prelude/py.ts` (импорт `import * as py from '../_prelude/py'`): `len/list/contains/eq/getItem/slice/at/range/enumerate/zip/sorted/min/max/sum/round(банковское)/divmod/floordiv/mod/isclose/isinstance`, словари (`dict/items/keys/values/get/setdefault/pop`), `deque`, форматирование (`fmt` для f-строк с format-spec, `format`, `percentFormat`), даты (`datetime/date/timedelta/addSpan/subSpan/diff/weekday/dateOf/timeOfDay/replace/strftime/strptime`), арифметика с учётом `Date`/`TimeSpan` (`add/sub/mul/div`), `np` (среднее/сумма/std/cumsum/…) для скалярных случаев. Дата LEAN — JS `Date`, поля UTC = локальное время алгоритма.
- **Выражения**: f-строки → шаблонные строки; comprehension → `py.list(...).filter().map()`/`flatMap`; `for i in range(a, b)` → классический цикл; `in` → `py.contains`; `==` → `py.eq` кроме литералов/enum/`len`; индексация: число → `[i]`, отрицательное → `py.at`, срез → `py.slice`, строковый ключ → `py.getItem`, иначе `.get(key)` (индексаторы managed-типов на мосту — `get/set/has`); `.date()`/`.time()` → `py.dateOf/py.timeOfDay`; `Object.ReferenceEquals` → `===`; исключения → `new Error`/`Object.assign(new Error(msg), { name })`, `RegressionTestException` остаётся managed; `Symbol` → `QCSymbol`, `PythonData` → `JsData`, `PythonIndicator` → `JsIndicator`, `ETFConstituentData` → `ETFConstituentUniverse` (стабы Python называют устаревший тип); `bytes(s, 'utf-8')` → `Buffer.from(s, 'utf-8')`.
- **Вложенные типы**: `Futures.Indices.SP500EMINI`, `OptionPriceModels.QuantLib.barone_adesi_whaley()` — через `declaringType`/`nested` в манифесте (см. ниже).

Транслятор — инструмент разработчика, не часть пакета; он не компилирует произвольный Python (нет generators, `with`, множественного наследования, `*args`), а покрывает диалект регрессионных алгоритмов.

## Дыры, найденные корпусом и закрытые в мосте/ApiGen

| Симптом в порте | Причина | Исправление |
|---|---|---|
| `Futures.Indices`, `Futures.Metals`, `OptionPriceModels.QuantLib` отсутствуют в d.ts и в рантайме | `ApiManifest.Build`/`Interop.TypeCatalog` пропускали `IsNested`; прокси не знал о вложенных типах | манифест описывает публичные вложенные типы (`declaringType`, у родителя — `nested`); `MemberResolver.MemberKind` → `"type"`, `Interop.NestedType(typeId, name)`; прокси `defineStaticMember` ставит геттер на класс вложенного типа; в d.ts — `static readonly Indices: typeof Futures_Indices` и класс `Futures_Indices`; глобалами вложенные типы не становятся |
| `shouldEmitInsight` (protected virtual в `ConstantAlphaModel`) нет в d.ts, `super.shouldEmitInsight(...)` не разрешался | манифест и резолвер смотрели только `Public` | protected virtual методы/свойства попадают в манифест с флагом `protected` (в d.ts — `protected …`); `MemberResolver.GetMembers` видит `IsFamily`/`IsFamilyOrAssembly` члены (private/internal — по-прежнему нет); поля и события остаются только публичные (backing-поля `<X>k__BackingField` — не API) |
| `null` для ссылочного параметра (`new ApplyFundsSettlementModelParameters(…, None)`) | strictNullChecks | транслятор пишет `null!` в аргументах; `return None` в duck-typed классе без базы → `return null as any` |
| `defaultMarkets() returned JSObject, expected IReadOnlyDictionary` — переопределённое свойство возвращает `Map`/объект; `setParameters({...})` | мост не знал словарей | kind 7 (`$entries`): `Map`/plain-object → `Dictionary<K,V>` в обе стороны ([06-bridge.md](06-bridge.md)); в d.ts словарные параметры принимают `ManagedDictionary<K,V> \| Map<K,V>` (и `Record` для строковых/числовых ключей) |
| `setSettlementModel(new CustomSettlementModel())` — класс без базы, реализующий `ISettlementModel` по форме | pythonnet допускает duck-типизацию интерфейсов | kind 8 (`$duck`): `JsSubclass.Implement` эмитит реализацию интерфейса поверх JS-объекта; обратно в JS возвращается исходный объект |
| `canSubmitOrder` → `return False, message` (Python-кортеж на `out`-параметр) | `out`-методы были исключены из манифеста, резолвера и эмиттера | `out`-параметры: вызов возвращает `[result, out…]`, переопределение возвращает такой же массив; транслятор аннотирует тип возврата кортежем |
| `ema(symbol, 30, Resolution.DAILY)` давал `-6.3e14` | enum-число проигрывало `decimal` в оценке перегрузок | enum с определённым членом — 9 |
| `py.eq(symbol, option_contract)` ложно | `Equals` разных типов | `op_Equality` с неявными преобразованиями |
| `x.data_consolidated += handler` | события | транслятор: `+=`/`-=` на событии → `.add()`/`.remove()` (по `EVENT_NAMES` манифеста) |
| `self.spy_ticket.update_requests[0]` — `undefined` | `[0]` на managed `IList` | транслятор пишет `py.getItem(x, 0)` (у managed-списка — `get(i)`), `[i]` остаётся только для известных JS-массивов (литералы, `sorted()`, срезы и присвоенные из них переменные/поля) |

## Ручные правки

Порт, в первых 400 символах которого есть `py2ts: manual`, транслятор не перезаписывает (печатает `hand edited, kept`). Ручной порт нужен там, где Python-версия работает с pandas (`history(...).iterrows()`, `sort_index`, `loc`, `unstack`) — на TS это итерация по managed-перечислению (`py.list(this.history(...))`) с теми же вызовами `history` (счётчик `AlgorithmHistoryDataPoints` сравнивается); и там, где Python проверяет детали собственного преобразования в DataFrame (у `FundamentalRegressionAlgorithm` — различие экземпляров `earningreports` и приватных `_time_provider`), которым нет аналога над managed-объектами. Сейчас ручных портов три: `FundamentalRegressionAlgorithm`, `CustomDataObjectStoreRegressionAlgorithm`, `BasicTemplateFuturesHistoryAlgorithm`.

## Статус

См. [05-worklog.md](05-worklog.md): по каждому batch — сколько черновиков, сколько прошло tsc без правок, сколько совпали по статистике, список ручных правок и known-failures.
