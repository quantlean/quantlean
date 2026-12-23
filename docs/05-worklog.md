# Журнал работ

Формат: дата, что сделано, чем проверено, что обнаружено. Самые свежие записи — внизу.

## Статус фаз (PLAN.md §9)

| Фаза | Статус | Критерий |
|---|---|---|
| 0. Каркас, интероп | ✅ | `Ping`, `Date`, `byte[]`, колбэк JS→C#→JS, исключения в обе стороны, `new Thread` → `PlatformNotSupportedException`; тот же бандл в `worker_threads` |
| 1. Ядро LEAN в wasm | ✅ | `dotnet publish -r browser-wasm` всех проектов ядра без ошибок, бандл 51 МБ, старт 250 мс, `typeof(QCAlgorithm/Engine/Brokerage)` резолвятся |
| 2. Бэктест C# без потоков | ✅ | полный прогон 768 алгоритмов: 761 совпали, 7 расхождений разобраны и исправлены (1 — известное ограничение, `VBaseSignalExport`); контрольный прогон после правок — 767 совпали, 1 known-failure, 85 мин |
| 3. Мост JS↔C# | ✅ | `BasicTemplateAlgorithm` на TS = статистика C#; `schedule.on`, `consolidate` с колбэками, исключение в `onData` → `RuntimeError`; 5 TS-портов проходят |
| 4. ApiGen, глобалы, JS-подклассы | ✅ | `api-manifest.json` + `types/globals.d.ts` (tsc strict = 0 ошибок), `tests/typings`; `extends AlphaModel/JsData/JsIndicator` — 3 порта со статистикой C#; 8/8 TS-портов, 12/12 тестов `test:bridge` |
| 5. CLI и загрузчик | ✅ (без `object-store`, `library`, `report`, `research`) | `qc-lean init && create-project T && backtest T` в пустой папке → `T/backtests/<ts>/` в формате LEAN, статистика = BasicTemplate; стартовый проект проходит `tsc`; `--debug inspector` ждёт отладчик на 9229; 29 тестов `test:cli` |
| 6. Корпус паритета TS | ⏳ batch 1–3 | 190 каталогов в `tests/parity/` (батчи 1–3 + ручные порты + базовые классы) проходят tsc и совпадают с C#-статистикой и счётчиками данных, кроме 2 known-failures и 1 записи с `CanRunLocally == false`: `QC_REGRESSION=all vitest run tests/regression/typescript.test.mjs`; остаётся ~190 пар X.cs+X.py ([08-parity-corpus.md](08-parity-corpus.md)) |
| 7. Live-контур C# | ⏳ | |
| 8. JS-брокер, live-команды | ⏳ | |
| 9. optimize/data/build | ⏳ | |
| 10. Дистрибутив | ⏳ | |

## 2026-12-23

### Фаза 5 — CLI `qc-lean` и ClientLoader ([07-cli.md](07-cli.md), [ADR-10](02-architecture-decisions.md))
- Тест-first: сначала `tests/cli/client-loader.test.mjs` с fixtures-workspace (`.env`×2, `config/{setup,loader,alias}.config.ts`, папка `shared`, цикл модулей, JSON, TSX, `node_modules`), затем `lib/loader/*`. Babel 8 убрал опции `bugfixes`, `allowDeclareFields`, `allExtensions/isTSX` — пресеты теперь без них (TSX определяется по расширению файла, `preset-react` подключается отдельно).
- Движок грузит TS-стратегии только через ClientLoader (`lib/engine/algorithm-loader.mjs` → `bindJsAlgorithm({entry, className, projectDir, workspaceDir})`), поэтому 8 TS-портов регрессионного харнеса прошли через новый загрузчик без изменений (`test:bridge` 21/21 вместе с loader-тестами).
- Парсер команд — свой (`lib/cli/args.mjs`), `commander` снят: нужна точная форма click и `--parameter NAME VALUE` (`nargs: 2`, повторяемая). Тесты парсера сравнивают текст `--help` и ошибок побайтно.
- `sample-data/` (1.9 МБ: SPY minute 2013-10-04…11, hour, daily, map/factor, `market-hours.json`, `symbol-properties-database.csv`) собирается `scripts/build-sample-data.mjs` из `lean/upstream/Data`; `init` копирует его в `data/`. Первый вариант брал устаревший `market-hours-database.json` — LEAN пишет об этом error в лог, заменён на `market-hours.json`.
- Приёмочный сценарий в пустом каталоге: `init → create-project "My Project" → backtest` — 8–9 с, статистика совпала с `BasicTemplateAlgorithm` (End Equity 101691.92), результаты `MyProject.json`, `-order-events.json`, `-summary.json`, `log.txt`, `config`.
- `tsc` стартового проекта: `"types": ["qc-lean/types/globals"]` не разрешался (TS ищет пакет, а не файл) → `exports["./types/globals"]` в `package.json` + ссылка `node_modules/qc-lean` в workspace от `init`. После этого `tsc -p tsconfig.json` = 0 ошибок; проверяется в `cli.test.mjs`.
- `--debug inspector`: воркер с `execArgv: ['--inspect-brk']` не печатает `Debugger listening` и снаружи не доступен → исполнитель задания вынесен в `lib/engine/job.mjs`, добавлен `process-host.mjs` для `child_process.fork` с `--inspect-brk=9229`. Урок из теста: убитый `SIGKILL` CLI оставлял хост, замерший на `--inspect-brk`, и он держал порт — следующий запуск молча шёл без отладчика («address already in use»). Теперь CLI снимает хост по SIGINT/SIGTERM и при выходе, тест убивает группу процессов.
- Debug/SystemDebug-пакеты LEAN сериализуются с PascalCase (`Message`), а не `sMessage`; они и ошибки пишутся и в консоль, и в `log.txt` (в lean-cli `log.txt` — весь вывод контейнера).
- Не реализовано из фазы 5 (отложено к фазам 7–9, когда появятся ObjectStore-команды, QuantBook и отчёт): `object-store *`, `library add/remove`, `report`, `research`.


### Фаза 0
- Поставлен .NET SDK 10.0.405 (`dotnet-install.sh`) и workload `wasm-tools`. LEAN склонирован на `b07eecfc` (HEAD upstream на эту дату совпадает с коммитом из плана).
- Проект-проба `browser-wasm`: `[JSExport]`/`[JSImport]`, `setModuleImports`. Под Node 22 работают: строки, `int`, `double`, `byte[]` ↔ `Uint8Array`, `DateTime` как мс, вызов JS-функции из C# (`JSObject`), исключения C# → JS `ManagedError` с `managed_stack`; `new Thread().Start()` → `PlatformNotSupportedException`. Тот же бандл грузится в `worker_threads` (старт ~190 мс).

### Фаза 1
- `lean/Lean.Node/Lean.Node.csproj` с `ProjectReference` на Common, Algorithm, Algorithm.Framework, Indicators, Engine (транзитивно Brokerages, Api, Algorithm.CSharp), AlgorithmFactory, Configuration, Logging, Compression, Queues. **Собралось с первого раза**, включая `Python.Runtime.wasm`, Accord, NodaTime, Newtonsoft (ADR-2). Бандл 51 МБ, старт 243 мс.

### Фаза 2
- Прочитан путь бэктеста (`Engine.Run`, `AlgorithmManager.Run`, `BaseResultsHandler`, `BacktestingSetupHandler`, `Composer`, `Isolator`, `SubscriptionUtils`, `WeightedWorkScheduler`, `DataMonitor`, `OS`, `BrokerageTransactionHandler`, `JobQueue`, `Config`, `Globals`). Список правок — [04-lean-patches.md](04-lean-patches.md).
- Проверен `-sNODERAWFS=1`: не сработал без `WasmBuildNative=true` (нативная часть берётся готовой из пакета и не перелинковывается), с ним — `File.*` из wasm идёт в ФС хоста (ADR-1).
- Написаны `NodeApi` (сгенерирован из `IApi.cs` скриптом), `NodeMessagingHandler`, `NodeLogHandler`, `NodeSetupHandler`, `NodeLeanManager`, `NodeJobQueue`, `Runtime.Initialize/RunBacktest`, экспорты `Init/RunBacktest`.
- Ошибки по пути и их починка: `LocalLeanManager.SetAlgorithm` приводит `IApi` к `Api.Api` → `NodeLeanManager`; `JobQueue.AcknowledgeJob` зовёт `Console.Read()` → `NodeJobQueue`; синтаксическая опечатка в патче `Engine.cs`.
- **Первый бэктест `BasicTemplateAlgorithm` в wasm под Node: статистика совпала с `ExpectedStatistics` по всем ключам.** 3 943 точки за 2,4 с (интерпретатор Mono, ~2k точек/с — замер скорости для фазы 2 зафиксирован; AOT — позже).
- Раннер на 11 алгоритмов: 8 совпали полностью; `CoarseFineFundamentalRegressionAlgorithm` — 0 ордеров (нужен `TestFundamentalDataProvider` из `Tests/`, как и в харнесе LEAN); `ConsolidateRegressionAlgorithm` — кастомные данные качаются по HTTP синхронно, в wasm «reader was empty» (ADR-7); `BasicTemplateFuturesAlgorithm` — статистика разошлась (разбирается). Два процесса не завершились после готового результата — таймеры LEAN в event loop (ADR-5): воркер теперь всегда `terminate()`.

### Разработка через тесты (по запросу)
- Перенесён харнес `Tests/RegressionTests.cs` + `AlgorithmRunner.cs` на vitest: [03-testing.md](03-testing.md). Каталог из 788 алгоритмов строится рефлексией в wasm (`RegressionCatalog()`), 768 запускаемы локально, 344 с Python-двойником. Первая генерация дала 37 ошибок `NullReferenceException` в `SecurityIdentifier.GetFirstTickerAndDate`: конструкторы алгоритмов создают `Symbol`, нужна инициализация map-file-провайдера как в `TestGlobals.Initialize()` — исправлено, 0 ошибок.
- Расхождение `AlgorithmHistoryDataPoints` (ожидалось 0, получено 6) у `BasicTemplateAlgorithm`: `BacktestingResultHandler.RunResultsAnalysis` вызывает `ResultsAnalyzer`, который делает `History(SPY, Daily)`. В харнесе LEAN это отключено через `RegressionResultHandler.RunResultsAnalysis = false` — добавлен такой же `Testing/RegressionResultHandler` и подключён в харнесе.

### Smoke-набор: 16/16
- Три падения smoke-набора разобраны:
  - `ParameterizedAlgorithm` — ждал параметры `ema-fast`/`ema-slow` из `Launcher/config.json`; харнес теперь передаёт их как `parameters`.
  - `CustomDataRegressionAlgorithm`, `ConsolidateRegressionAlgorithm` — две причины. (1) Нет download-провайдера: сделан хост-вызов `download` (ADR-7, `lib/engine/download.mjs`, `NodeApi.Download/DownloadBytes`, регистрация в `NodeLeanManager`). (2) После этого загрузка всё равно не стартовала, без единой строки в логе: `HandleRemoteSourceFile` глотает исключения. Диагностический экспорт `TestCrypto()` показал, что в browser-wasm `MD5.HashData` бросает `CryptographicException: Cryptography_UnknownHashAlgorithm` (SHA-256 работает), а имя файла кэша — `url.ToMD5()`. Патч: `Common/Util/ManagedMd5.cs` + ветки `IsBrowser()` в `Extensions.ToMD5/GetMD5Hash` (проверено против `md5sum`).
- Диагностические экспорты `TestDownload(url)`/`TestCrypto()` оставлены в `Bridge/Exports.cs` — дёшевы и полезны при отладке окружения.
- **Smoke-набор vitest: 16 из 16 за 82 с (`QC_JOBS=4`).** Самый долгий — `BasicTemplateFuturesHistoryAlgorithm`, 56 с.
- Патчи форка экспортированы в `lean/patches/lean-browser.patch` (`scripts/export-patches.mjs`, обратная проверка `git apply --check -R` проходит); `scripts/apply-patches.mjs` воспроизводит форк на чистом клоне. Добавлен `global.json` (SDK 10.0.405).
- Запущен полный прогон C# (`QC_REGRESSION=all`, 768 алгоритмов, `QC_JOBS=4`) — отчёт `tests/.runs/full-csharp.json`; результаты — следующей записью.

### Фаза 3 — мост JS ↔ C# ([06-bridge.md](06-bridge.md))
- Отказ от ручного набора прокси (PLAN §9 фаза 3) в пользу универсальных ленивых прокси на `Proxy`-ловушке + `MemberKind`: любой член любого типа доступен сразу, генератор нужен только для `.d.ts`.
- Протокол аргументов `(values, kinds)` вместо JSON; результаты — тегированные `Int32Array`. Выяснилось: `JSType.Any` не пропускает JS-функции как `JSObject` («JSObject proxy is not supported for function») — функции идут по id из JS-реестра.
- `AlgorithmJsWrapper` сгенерирован из `AlgorithmPythonWrapper.cs` (`scripts/gen-algorithm-js-wrapper.py`), чтобы 80 делегирующих членов не расходились с upstream.
- Первый запуск TS-алгоритма: `Please override the Initialize() method` — `hasMember` обрывал обход на самом экземпляре (унаследованный маркер прокси-прототипа), нужен `hasOwnProperty`. Затем `NullReferenceException` в `BrokerageTransactionHandler.Initialize`: движок делает `_algorithm as AlgorithmPythonWrapper` — введён `IAlgorithmWrapper` (патч в 4 файлах движка).
- **`BasicTemplateAlgorithm` на TypeScript даёт статистику C# полностью** (End Equity 101691.92 и т.д.). 1 ордер, 3 943 точки, 2,6 с.
- Generic-методы без явных типов (`consolidate(symbol, period, tickType, handler)` — `Consolidate<T>` где T только в `Action<T>`): добавлен `GenericInference` — унификация по runtime-типам аргументов, а для `T : IBaseData` тип подписки по правилу PyObject-перегрузок (бары — как есть, иначе `BaseData`; первая версия брала `Tick` и ломалась на «consolidator's output type is QuoteBar but the handler's input type is Tick»).
- Порты: `BasicTemplateAlgorithm`, `BasicTemplateFrameworkAlgorithm` (конструкторы моделей фреймворка, массив `Symbol`, `TimeSpan`, enum'ы), `SecurityToSymbolRegressionAlgorithm` и `DefaultSchedulingSymbolRegressionAlgorithm` (`schedule.on`, строка→`Symbol`, `RegressionTestException` из JS), `CorrectConsolidatedBarTypeForTickTypesAlgorithm` (`consolidate`, `instanceof`, `quit`). **5/5 проходят**, плюс `tests/bridge` (исключение из `onData` → `RuntimeError`).
- Диагностика перегрузок `QC_BRIDGE_TRACE=1`, экспорт `Interop.SetTrace`.
- Полный прогон C# перезапущен на снимке рантайма (`tests/.runs/runtime-snapshot`): первый прогон был испорчен пересборками (`dotnet publish` переписывает бандл под работающими воркерами → 488 ложных `Crashed`).

### Фаза 4 — ApiGen ([ADR-8](02-architecture-decisions.md))
- `Interop.ApiManifest()` + `scripts/gen-api.mjs` → `api-manifest.json` (2762 типа, 2689 глобалов) и `types/globals.d.ts`. Первый `tsc` дал 31 ошибку четырёх видов: скрытие перегрузок в наследниках (домешиваем базовые перегрузки), статические члены generic-классов с `T` (→ `any`), наследование от прелюдийных интерфейсов (`extends` → declaration merging), rest-параметры с функциональным типом (скобки). Сейчас — 0 ошибок в strict-режиме.
- Выяснилось, что сборка `QuantConnect.Algorithm.Framework` (ConstantAlphaModel и др.) не загружалась до `Init` — каталог типов её не видел; `Runtime.EnsureAssembliesLoaded()` теперь форсирует и её, а `TypeRegistry` зовёт его сам.
- Мост: регистр имён — fallback без учёта регистра (`ema` → `EMA`); `installGlobals` скрывает `QuantConnect.Algorithm.CSharp`/`Node`/`Python` (доступны через `Lean.type`).
- Тесты: `tests/typings` (имена глобалов в манифесте = имена в рантайме; `tsc -p tsconfig.json` по портам и фикстурам), фикстура `MemberNamingAlgorithm` (ema/sma, `Market.USA`, enum'ы, `string → Symbol`, события `.add`, `toArray`, `TimeSpan`).
- Урок: поле TS-класса с именем члена API (`private ema!: ...`) затеняет метод (`this.ema` становится `undefined` — семантика define для полей класса); typecheck это ловит.
- Проверено: `System.Reflection.Emit` работает в browser-wasm, включая тела методов через `ILGenerator` (пробы `TestReflectionEmit`, `TestEmitOverride`) — основа для JS-подклассов managed-типов.

### Фаза 2 — полный прогон C# (768 алгоритмов, 66 мин, `QC_JOBS=4`)
- **761 совпали, 7 расхождений**, все разобраны:
  - `BacktestingBrokerageRegressionAlgorithm`, `WarmupMinuteResolutionRegressionAlgorithm` — «Unable to find an algorithm named …»: классы `internal`, а `Composer` отдаёт только публичные типы. `NodeSetupHandler` теперь, как `Loader` LEAN, ищет и по `Assembly.GetTypes()`.
  - `FillForwardStrictEndTime{Daily,Hour,Minute}RegressionAlgorithm` — читают `../../TestData/<Name>.zip`; `PersistentCustomDataUniverseRegressionAlgorithm` — `../../../Tests/TestData/daily-stock-picker-backtest.csv`. Харнес LEAN работает из `Tests/bin/Debug`, наш — из корня репозитория. Теперь `runRegressionCase` делает `process.chdir(lean/upstream/Tests/bin/Debug)` (пул `forks`), кэш загрузок закреплён через `cache-location` ([03-testing.md](03-testing.md)).
  - `VBaseSignalExportDemonstrationAlgorithm` — `HttpClient.SendAsync(...).Result` → `PlatformNotSupported` в browser-wasm (блокирующее ожидание). Записан в `known-failures.json`; нужен Node-ориентированный `HttpMessageHandler` поверх синхронного `download` — сделаем вместе с live-контуром, где HTTP нужен брокерам.
- Все 6 исправленных кейсов проходят; контрольный полный прогон на свежем снимке рантайма (`tests/.runs/full-csharp-2.json`): **767 совпали, 1 пропущен** (`VBaseSignalExport`, known-failure), 0 расхождений, 85 мин при `QC_JOBS=4` (медиана 7,8 с на алгоритм; дольше первого прогона, потому что параллельно шли прогоны TS-портов). Фаза 2 закрыта.

### Фаза 4 — JS-подклассы managed-типов ([ADR-9](02-architecture-decisions.md), [06-bridge.md](06-bridge.md))
- Вместо ручных `*JsWrapper` — `Reflection.Emit`-подклассы для любого `class X extends ManagedType` (`Bridge/JsSubclass.cs`): override-ы виртуальных членов с диспетчеризацией в JS, `super`-guard, JS-двойники для экземпляров, созданных из C# (`Clone`, `Reader`). Базовые классы `JsData`/`JsIndicator` в `Api/JsBases.cs`.
- Порты и что они вскрыли:
  - `AddAlphaModelAlgorithm` (`extends AlphaModel`) — совпал сразу; потребовал в `.d.ts` возвращать `Iterable<T>` из виртуальных методов (JS возвращает массив).
  - `CustomWarmUpPeriodIndicatorAlgorithm` (`extends JsIndicator`) — совпал (360 точек истории, 85 с). Типизация: подкласс объявляет одну сигнатуру `update(input: IBaseData)`, а база имеет перегрузку `update(time, value)` → в генераторе невиртуальные перегрузки группы с виртуальной расширяются (`time: Date | IBaseData`), виртуальность считается по иерархии.
  - `CustomDataRegressionAlgorithm` (`extends JsData`) — четыре причины расхождений по очереди: (1) эмитированный `Reader(config, StreamReader, …)` включал потоковый путь `ImplementsStreamReader()` — пропускаем перегрузки с `TextReader/Stream` и `[Obsolete]`; (2) `Func<Security, IEnumerable<BaseData>>` против `Func<Security, BaseData>` в `FuncSecuritySeeder` — при равных перегрузках делегатов предпочитаем более широкий результат; (3) `addData(Bitcoin, 'BTC', res)` привязывался к `AddData(Type, Symbol underlying, …)` через `string → Symbol`, а не к `AddData<T>(string, Resolution?)` — символ получал базовый актив и `GetLastKnownPrices` возвращал пусто; явные type-аргументы теперь засчитываются как точные совпадения; (4) `coin.endTime = time + 1 день` двигал `Time` (в `BaseData` `EndTime` — псевдоним `Time`), последний бар выпадал за конец бэктеста (DataPoints 49 вместо 50, End Equity по цене предыдущего дня) — `JsData.EndTime` независим, как в `PythonData`; (5) имя эмитированного типа попадало в символ (`BTC.Bitcoin_1`) — теперь тип зовётся как JS-класс.
- Диагностика, которая помогла: `QC_BRIDGE_TRACE=1` теперь печатает и вызовы JS из эмитированных подклассов (`JsSubclass: -> JS Bitcoin.reader`), экспорты `Interop.CallVirtual`/`DescribeSubclass` для проверки подкласса вне движка; сравнение «тот же алгоритм с C#-типом `Bitcoin` из JS» сразу отделило проблемы подкласса от проблем привязки перегрузок.
- Итог: `test:bridge` — 12/12 (8 TS-портов, мост, типизация), `tsc --strict` — 0 ошибок.

### Фаза 6 — корпус паритета, batch 1 ([08-parity-corpus.md](08-parity-corpus.md), [ADR-11](02-architecture-decisions.md))
- Написан транслятор `scripts/py2ts.py` (Python `ast` → черновик TS по манифесту API): 44 алгоритма первой партии + 19 зависимостей (базовые классы, импортируемые модули → `tests/parity/_lib/`) = 63 черновика; к ним 8 ранее написанных вручную портов — всего 71 каталог в `tests/parity/`. Рантайм-прелюдия `tests/parity/_prelude/py.ts` (list/len/eq/getItem/slice/sorted/round/dict/deque/datetime/timedelta/fmt/strftime, np.*).
- Фильтр 1 — `tsc -p tsconfig.json` (корпус включён в проект, `@types/node`): 0 ошибок. Фильтр 2 — прогон: первый полный — 53/71, после правок моста и транслятора — **71/71** (`tests/.runs/ts-batch1-final.json`, 5 мин при `QC_JOBS=3`).
- Дыры моста/ApiGen, закрытые корпусом (подробно — таблица в 08): вложенные типы (`Futures.Indices`), protected virtual-члены (`shouldEmitInsight`), словари `Map`/объект ↔ `Dictionary` (kind 7), duck-типизация интерфейсов (kind 8, `setSettlementModel(new CustomSettlementModel())`), `out`-параметры как кортеж `[result, out…]` (`canSubmitOrder` → `return [false, message]`), оценка enum-параметра выше `decimal` (`ema(symbol, 30, Resolution.Daily)` давал `-6.3e14`), `default(T)` для `[Optional]` без значения, `op_Equality` в `Interop.Equals` (`symbol == optionContract`).
- Правки транслятора по итогам прогона: события `+=` → `.add()`; `self.method` как значение → `.bind(this)`; `Base.method(self, …)` → `super.…`; `.date()/.time()` → `py.dateOf/py.timeOfDay`; class-attrs — `static` только при обращении через имя класса (иначе ломались переопределения в подклассах); `[i]` на managed-списке → `py.getItem`; pandas-kwargs (`flatten=True`) отбрасываются; `TYPE_RENAMES` (`ETFConstituentData` → `ETFConstituentUniverse`); метка `py2ts: manual` защищает ручные порты.
- Ручные порты: `FundamentalRegressionAlgorithm` (pandas-ассерты переписаны поверх `py.list(history)`; проверка различия экземпляров `earningreports` опущена — это свойство DataFrame-конверсии, в C#-версии её нет), `CustomDataObjectStoreRegressionAlgorithm`, `BasicTemplateFuturesHistoryAlgorithm` (`iterrows` → итерация по барам).
- Прочие наборы после правок моста: `tests/bridge`, `tests/cli`, `tests/typings` — 33/33.
- Диагностика: `this.log()` из алгоритма теряется при runtime error до сброса результатов — для отладки порта надёжнее `console.error` (попадает в вывод vitest).


### Фаза 6 — корпус паритета, batch 2–3 ([08-parity-corpus.md](08-parity-corpus.md))
- Batch 2 (60 самых коротких из оставшихся) и batch 3 (следующие 60): черновики транслятора + 12 ручных портов (history с режимами/смещениями, полные данные цепочек опционов/фьючерсов, `IndicatorHistory`). Первый прогон: batch 2 — 46/59, batch 3 — 42/60; после правок моста, прелюдии и транслятора падавшие перепрогнаны — все проходят, кроме known-failures.
- Мост ([06-bridge.md](06-bridge.md)): ленивая итерация managed-перечислений (`GetEnumerator/EnumeratorNext/EnumeratorDispose`; `HistoryTick…` ждал 9 точек истории, материализация давала 2,7 млн и гигабайты), `valueOf()` → `Interop.ToNumber` (сравнение индикаторов), `set`-ловушка статических свойств (`MarketOnCloseOrder.submissionTimeBuffer`), `Interop.EqualsPlain` (`symbol == "?AAPL"`), `JsFunction.Result` для функций-фильтров (`null` → вселенная, массив символов/строк вселенной → `WhereContains`, в т.ч. extension-метод), duck-объекты возвращаются исходным JS-объектом, методы с `PyObject` исключены из перегрузок (`DynamicSecurityData.Get`), `TryImplicit` не падает на отвергнутом значении, `out`-параметры в d.ts как кортеж.
- Транслятор: `const` для однократно присвоенных локалов (интерфейсные свойства API — `any`), `py.get` вместо managed `.get`, `py.eq` для строковых литералов, `py.iter`/`py.gen` (ленивая итерация, ключи словаря), `list += list` → `push`, `{}` → `Map`, `timedelta % timedelta` → `py.mod`, `.timestamp()`, enum-итерация, `pow`, PascalCase системных enum, порядок `super()`, индексная сигнатура кастомных данных, выбор перегрузки по грубому типу аргумента, `self.history[Tick]` без `bind`, импортированные классы как type-аргументы.
- Раннер: записи каталога с `CanRunLocally == false` пропускаются, как в C#-харнесе (`BasicTemplateIndexOptionsAlgorithm`).
- Known-failures TS: `VBaseSignalExportDemonstrationAlgorithm` (SHA3-256 нет в browser-wasm), `RegressionAlgorithm` (тиковый SPY с `OnData` на каждый тик — память; до прохода по производительности).
- Полный прогон корпуса (190 каталогов, `QC_JOBS=3`, ~45 мин): 185 прошли, 3 пропущены (2 known-failures + `CanRunLocally == false`), 2 упали (`LimitIfTouched*`: `py.get` на `OrderTicket.Get(OrderField)` возвращал `null` — прелюдия теперь вызывает собственный `get` managed-объекта без словарного протокола; перепрогон — 2/2). Быстрые наборы `tests/bridge`, `tests/cli`, `tests/typings` — 33/33.
