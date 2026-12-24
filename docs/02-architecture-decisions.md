# Архитектурные решения и отклонения от PLAN.md

Каждое решение: что в плане, что сделано, почему.

## ADR-1. Файловый ввод-вывод: NODERAWFS вместо хост-функций `readFile/writeFile`

**План (§4.1, §4.2):** `NodeDataProvider`/`NodeObjectStore` через `[JSImport] readFile/writeFile/listDir`, метаданные `Data/` — в виртуальную ФС через `WasmFilesToIncludeInFileSystem`.

**Сделано:** нативная часть рантайма перелинкована с флагом Emscripten `-sNODERAWFS=1` (`WasmBuildNative=true`, `EmccExtraLDFlags`). В этом режиме `System.IO.File/Directory/FileStream` внутри wasm обращаются напрямую к файловой системе Node: `Directory.GetCurrentDirectory()` = `process.cwd()`, абсолютные и относительные пути хоста работают как есть, zip читается через `System.IO.Compression`.

**Следствия:** `DefaultDataProvider`, `LocalDiskMapFileProvider`, `LocalDiskFactorFileProvider`, `LocalObjectStore`, `MarketHoursDatabase.FromDataFolder()`, `SymbolPropertiesDatabase`, запись результатов `BacktestingResultHandler.SaveResults`, чтение `Config` — всё это работает без единой правки и без дублирования формата. `data-folder` в `lean.json` указывает на реальную папку. Ограничение — только Node (не браузер), что и так является целью проекта. Проверено на Linux; Windows-пути требуют проверки на фазе 10.

## ADR-2. pythonnet не удаляется из сборки (пока)

**План (§3, фаза 1):** удалить Python из ~110 файлов и 969 generated-файлов, снять `PackageReference QuantConnect.pythonnet`.

**Сделано:** `QuantConnect.pythonnet` — чисто managed-сборка (`Python.Runtime.dll`, ~500 КБ), она компилируется в `browser-wasm` без изменений и инертна, пока никто не вызывает `Py.GIL()`/`PythonEngine`. В путях бэктеста/лайва для `Language.CSharp` этого не происходит.

**Почему:** нулевой объём правок вместо тысячи файлов; патч-серия к upstream остаётся маленькой и обозримой. Удаление остаётся возможным позже (размер бандла, время старта), но не является условием работоспособности. Риск: случайный вызов Python-перегрузки из TS-прокси — исключается генератором API (фаза 4), который не экспортирует члены с `PyObject` в сигнатуре.

## ADR-3. Форк как патч-серия поверх закреплённого коммита

**План (§9, фаза 0):** форк `QuantConnect/Lean`, тег `node-base`, ветка `node`.

**Сделано:** upstream клонируется на `b07eecfc` в `lean/upstream/` (gitignored), правки хранятся как `lean/patches/*.patch` и применяются скриптом; `Lean.Node` ссылается на проекты upstream через `ProjectReference` с относительными путями (`$(LeanRoot)`). Отдельный репозиторий-форк под организацией `quantlean` можно завести позже без изменения структуры — патчи ложатся на ветку `node` как коммиты.

**Правило для правок upstream:** все изменения поведения — под `OperatingSystem.IsBrowser()` (runtime-проверка, не `#if`), чтобы тот же исходник собирался и работал в обычном .NET без изменений. Полный список — в [04-lean-patches.md](04-lean-patches.md).

## ADR-4. Однопоточность: инлайн вместо потоков, «pump» вместо фоновых циклов

Все места, где LEAN заводит поток или ждёт другой поток (`Isolator`, result thread, `WeightedWorkScheduler`-воркеры подписок, `DataMonitor`), в браузерном рантайме заменены на синхронный вызов на том же потоке:

- `Isolator.ExecuteWithTimeLimit` → `codeBlock()` inline (лимиты времени/памяти не контролируются — их контролирует JS-сторона через таймаут воркера и `worker.terminate()`).
- Поток результатов → `DrainMessages()` + `Update()` вызываются из `ProcessSynchronousEvents` (каждый time slice) и из `Exit()`.
- Подкачка данных подписок (`SubscriptionUtils.CreateAndScheduleWorker`) → `SynchronousProducerEnumerator`, тянущий из enumerator-стека по требованию с той же логикой фильтрации/масштабирования цен, что и воркер.
- `Composer` → сканирование `AppDomain.CurrentDomain.GetAssemblies()` вместо каталога `*.dll`; `Lean.Node` форсирует загрузку всех сборок LEAN до первого обращения и помечен `[assembly: ComposerPluginAssembly]`, чтобы его `Node*`-классы находились по имени из `lean.json`.

## ADR-5. Жизненный цикл процесса — на стороне JS

Один wasm-экземпляр = один `worker_thread` = одно задание (бэктест, каталог, позже live-сессия). После завершения воркер всегда `terminate()`-ится: таймеры LEAN (`ZipDataCacheProvider`, `LocalZipMapFileProvider`) в однопоточном wasm переезжают в event loop Node и иначе держат процесс живым (наблюдалось: процесс не завершался после готового результата). Таймаут задания — тоже на JS-стороне.

## ADR-6. Конфигурация — файл `config` рядом с результатами, как в lean-cli

JS сливает `lean.json` → environment → `config.json` проекта → флаги CLI в один объект (`lib/engine/config.mjs`), пишет его в `<output>/config` и передаёт путь в `Init(configPath)`; C# делает `Config.SetConfigurationFile(path); Config.Reset(); Globals.Reset()`. Это гарантирует, что `config.json` lean-cli-проекта в текущей папке не будет случайно прочитан LEAN как его собственный конфиг.

## ADR-7. HTTP из wasm: синхронный помощник на worker + Atomics.wait, `HttpClientFactory` как точка подмены

`HttpClient` в browser-wasm работает поверх `fetch` и только асинхронно, а LEAN зовёт HTTP синхронно: `IDownloadProvider.DownloadBytes` (`RemoteFileSubscriptionStreamReader`, `QCAlgorithm.Download`), `HttpClient.SendAsync(...).Result` в signal-экспортах (vBase, Collective2, Numerai, CrunchDAO), `DownloadData`, `RestSubscriptionStreamReader`, `LiveOptionChainProvider`. На единственном потоке `.Result` незавершённой задачи никогда не завершится.

**Решение (две части).**

1. *Хост отвечает синхронно.* `lib/engine/sync-http.mjs`: вспомогательный `worker_threads`-поток делает `fetch`, вызывающий поток паркуется в `Atomics.wait` на общем `Int32` и забирает ответ через `receiveMessageOnPort` (тот же synckit-паттерн, что у `SyncBridge` брокера). Поток создаётся при первом запросе, `unref`'нут, живёт до конца процесса (или engine-воркера); Node разрешает `Atomics.wait` и в main-потоке (REPL `research`). Первая версия (фаза 2) порождала процесс `node -e fetch…` на каждую загрузку (~1 с); теперь запрос стоит миллисекунды, а код загрузки (`download.mjs`) — тонкая обёртка над `requestSync`. Хост-функции: `download(url, headersJson, user, pass) → Uint8Array` (GET, пустой массив при ошибке — LEAN повторяет в `DownloadBytesWithRetry`) и `httpRequest(method, url, headersJson, body) → JSON {status, statusText, headers, body base64} | {error}`.

2. *`HttpClient` движка идёт через хост.* В upstream добавлен `Common/Util/HttpClientFactory.cs` (`HandlerFactory`, `Create()`): без фабрики это `new HttpClient()`, поведение обычного .NET не меняется. Места `new HttpClient()` в коде, который компилируется в движок, переведены на `HttpClientFactory.Create()` (патчи `BaseSignalExport`, `Extensions.DownloadData`, `RestSubscriptionStreamReader`, `LiveOptionChainProvider`). `Runtime.Initialize` ставит фабрику на `Providers/NodeHttpHandler : HttpMessageHandler`, чей `SendAsync` возвращает уже завершённую задачу: тело запроса читается из памяти (`ReadAsByteArrayAsync` для `StringContent`/`FormUrlEncodedContent`/`ByteArrayContent` завершается синхронно; потоковое тело — `NotSupportedException`), ответ собирается из JSON хоста (`content-encoding`/`transfer-encoding`/`content-length` отбрасываются — `fetch` уже распаковал тело). Сетевые ошибки и таймауты — `HttpRequestException`, HTTP-статусы ошибок — обычный ответ, как у настоящего клиента.

Отвергнуто: подмена JS-`fetch` под `BrowserHttpHandler` (он всё равно асинхронен), многопоточный wasm (ADR-1), ручные `Send` в каждом месте LEAN (их много, и они в разных сборках).

Заодно `VBaseSignalExport` считает SHA3-256 имени коллекции управляемой реализацией `Common/Util/ManagedSha3.cs` (Keccak-f[1600], как `ManagedMd5`): в browser-wasm `SHA3_256.IsSupported == false`. Это сняло единственный known-failure C# (`VBaseSignalExportDemonstrationAlgorithm`, C# и TS).

Ограничение: ответы целиком буферизуются в памяти (нет потокового чтения) — для данных LEAN это и так норма (`DownloadBytes`).

## ADR-8. ApiGen — скрипт на Node поверх рефлексии в wasm, а не отдельное .NET-приложение

PLAN.md §4.2 предполагал `tools/ApiGen` как .NET-консоль. Сделано иначе: `Interop.ApiManifest()` (C#, `Bridge/ApiManifest.cs`) отдаёт рефлексивный дамп публичного API прямо из wasm-рантайма, а `scripts/gen-api.mjs` превращает его в `api-manifest.json` и `types/globals.d.ts` (`scripts/lib/emit-dts.mjs`, JSDoc из XML-доков `scripts/lib/xmldoc.mjs`). Причины: (1) один источник истины — те же сборки и тот же `TypeRegistry`, что и в рантайме, поэтому имена глобалов в типах и в `installGlobals` совпадают по построению (это проверяет `tests/typings`); (2) не нужен второй целевой рантайм (.NET для linux-x64) в сборке; (3) правила именования (camelCase, константы, `QCSymbol`) живут в одном JS-модуле рядом с мостом.

Правила типов: члены — camelCase (акронимы целиком: `EMA → ema`, `OHLCBar → ohlcBar`); статические константы (`static readonly`/`const` поля, статические get-only свойства) сохраняют имя C# (`Market.USA`, `TimeZones.NewYork`, `Field.Close`); enum'ы — `declare enum` с C#-именами членов; перегрузки — TS overload signatures, generic-методы — две формы (с явным `ManagedType<T>` первым параметром и без него); параметр типа `Symbol` принимает также `string`/`Security` (все `op_Implicit`-источники из манифеста); `Nullable<T>` → `T | null`; коллекции в параметрах — `Iterable<T>`, в результатах — `Enumerable<T>`/`ManagedList<T>`/`ManagedDictionary<K,V>`; `DateTime` → `Date`; `TimeSpan` — класс из прелюдии. Производный класс в C# свободно скрывает/дополняет перегрузки базового — в TS производный член обязан принимать всё, что принимает базовый, поэтому генератор домешивает унаследованные перегрузки в группу, а свойство, скрытое с другим типом, не переобъявляет. Файл компилируется `tsc --strict` без ошибок (`skipLibCheck: false`).

## ADR-9. Наследование managed-типов из JS — эмитированные подклассы, а не ручные `*JsWrapper`

PLAN.md §4.3 предполагал набор duck-typing обёрток (`JsIndicator`, `JsData`, `JsConsolidator`, обёртки моделей) по образцу `Python*Wrapper` из LEAN. Сделано иначе: `class X extends ManagedType` порождает настоящий подкласс через `System.Reflection.Emit` в рантайме ([06-bridge.md](06-bridge.md), «JS-подклассы»). Причины: (1) `Reflection.Emit` с телами методов работает в browser-wasm (проверено пробами), (2) один механизм покрывает все расширяемые типы — модели фреймворка, индикаторы, кастомные данные, консолидаторы, модели брокера/комиссий/исполнения — без написания и сопровождения обёртки на каждый, (3) движок видит обычный C#-объект, поэтому `Clone()`, `Activator`, `TypeMapping`, `ImplementsStreamReader()` и прочие рефлексивные места LEAN работают как для C#-типов. Ручные базовые классы остались только там, где Python-обёртки меняют контракт: `JsData` (независимый `EndTime`, как `PythonData`) и `JsIndicator` (хук `update`, `warmUpPeriod`, как `PythonIndicator`). Цена: невозможно расширить sealed-типы (как и в C#), и переопределяемы только виртуальные члены — статически типизированный аналог Python duck-typing, зато без «утиных» обёрток, расходящихся с upstream.

## ADR-10. CLI: собственный декларативный парсер и Babel-загрузчик; `--debug inspector` через дочерний процесс

**План (§5, §6):** ClientLoader на Babel с `require`-прокси; таблица команд/опций из одного описания, `--help` в форме click; отладка стратегии в inspector.

**Сделано:** парсер `lib/cli/args.mjs` (≈200 строк) вместо `commander`: таблица `{ name, args, options, commands, action }` даёт и разбор, и текст помощи, точно повторяющий раскладку click (`Usage: … [OPTIONS] COMMAND [ARGS]...`, отступ описания, выровненные колонки `Options:`/`Commands:`, `Try '… --help' for help.` + `Error: …`, exit 2). `commander` форматирует помощь иначе и не поддерживает `nargs: 2` для `--parameter NAME VALUE`. Загрузчик — Babel 8 (`preset-env`, `preset-typescript`, `preset-react`) + `vm.compileFunction`; варианты «только strip типов» (Node `--experimental-strip-types`, `amaro`) отвергнуты: не поддерживают enum/parameter properties/`.tsx`, не дают единого пути для CJS/ESM/TS и управляемого `require`.

**Отладка:** `worker_threads` с `--inspect-brk` не публикует порт инспектора наружу, поэтому при `--debug inspector` движок запускается в `child_process.fork` с `--inspect-brk=9229`; исполнитель задания общий (`lib/engine/job.mjs`), протокол сообщений тот же, что у воркера. В обычном режиме остаётся воркер: гарантированное завершение (`terminate`) и отсутствие второго процесса.

**Типы без установки пакета в проект:** `exports["./types/globals"]` в `package.json` + ссылка `node_modules/quantlean` в workspace, которую создаёт `init` — так `"types": ["quantlean/types/globals"]` из плана работает и для глобально установленного CLI.

## ADR-11. Корпус паритета строится транслятором-черновиком, а не ручным переводом и не «Python в wasm»

**План (§8):** порт 300+ Python-алгоритмов на TS по таблице переноса; статистика сравнивается с C#.

**Варианты:** (а) переводить каждый файл руками — 8 портов фаз 3–4 заняли по 20–40 минут на алгоритм, на 344 это недели, и каждая системная ошибка (имя члена, keyword-аргумент) повторяется в каждом файле; (б) исполнять Python в wasm (Pyodide/pythonnet) — не цель проекта (стратегии на TS), и pythonnet в browser-wasm не работает; (в) **транслятор черновиков на `ast`** (`scripts/py2ts.py`), который знает API из `api-manifest.json`, плюс небольшой Python-рантайм для портов (`tests/parity/_prelude/py.ts`).

**Решение:** (в). Транслятор — часть процесса разработки, а не продукта: он даёт читаемый TS, который правится руками там, где нужно, и главное — превращает каждую системную ошибку в правку одного места с перегенерацией всего корпуса. Побочный эффект — корпус системно находит дыры в мосте и ApiGen (вложенные типы, protected virtual), которые ручной порт обходил бы. Порты остаются обычными TS-файлами: тест-раннер и пользователь пакета транслятора не видят.

**Границы:** numpy/pandas-алгоритмы (20 из 344) не переводятся автоматически; то, что в них по смыслу — `history()` как DataFrame — в TS выражается через managed-перечисления и `py.sorted/py.np`, иначе уходит в known-failures с причиной.

## ADR-12. Live-цикл приостанавливается через `async/await`-гейт, а не переписывается в конечный автомат

**План (§7.4):** разбить `AlgorithmManager.Run` на `TryGetTimeSlice`/`ProcessTimeSlice`, чтобы хост вызывал обработку одного среза за шаг.

**Варианты:** (а) вынести тело цикла в метод «обработать срез» — это ~500 строк upstream-кода с десятком `return`/`break` внутри `catch`, локальными переменными между итерациями и `Stream()`; дубликат или глубокая перестановка, которую больно тащить при обновлении LEAN. (б) крутить цикл в отдельном потоке — в browser-wasm их нет. (в) сделать `Run` асинхронным и ждать там, где `LiveSynchronizer` ждал бы `ManualResetEventSlim`: синхронизатор отдаёт `null`, цикл `await`-ит `Func<Task> WaitForDataAsync`, хост по шагу завершает `TaskCompletionSource`.

**Решение:** (в). Патч `AlgorithmManager` — обёртка `Run` → `RunAsync`, хук и ветка `null`-среза (15 строк); `Engine.Run` → `RunAsync` с `await` вместо `Isolator` в браузере. В однопоточном рантайме Mono продолжение `TaskCompletionSource.SetResult` выполняется инлайн, поэтому `LiveStep()` синхронно доводит цикл до следующей паузы и возвращает состояние; если бы продолжение планировалось в очередь, `LiveStep` вернул бы `Task<string>` и JS ждал бы Promise — текущий контракт хоста это допускает. Для .NET вне браузера ничего не меняется: `Run` блокирующе ждёт `RunAsync`, а `null`-срез без хука означает конец потока (как в LEAN сегодня).

**Следствия:** порядок операций внутри среза полностью upstream-овский (парность сделок с бэктестом в `tests/live` — прямое следствие); `LiveSynchronizer`, `LiveTradingDataFeed`, `LiveTradingResultHandler` переиспользуются подклассами, а не копиями; цена — семантика «один шаг = все накопленные срезы до паузы», которую нужно помнить при реализации `step-on-data` и команд (они выполняются между срезами, см. 09-live.md).

## ADR-13. Источник live-данных — отдельный JS-модуль (`--data-provider-live`), а не часть JS-брокера

**План (§7):** `BrokerageJsWrapper` в части данных (`AggregationManager` + `pushTicks`).

**Решение:** данные идут через `NodeDataQueueHandler : IDataQueueHandler` (тот же интерфейс и `IDataAggregator`, что у брокеров LEAN), а JavaScript-сторона — `LeanDataProvider` из `quantlean/live`, выбираемый `--data-provider-live <module>` как в lean-cli. Причины: paper-торговля на чужом фиде (replay, CSV, вебсокет котировок без брокера) — основной сценарий фазы 7 и не требует брокера; replay-провайдер одновременно служит тестом паритета; контракт `pushTradeBars/pushQuoteBars/pushTicks` + ручные часы проще проверять отдельно от исполнения. JS-брокер фазы 8 реализует тот же контракт провайдера, когда он же источник данных.

## ADR-14. JS-брокер живёт в отдельном воркере, блокирующие вызовы LEAN идут через SyncBridge, ордера асинхронны

**План (§7.1):** брокер в главном потоке, `MessagePort` + `SharedArrayBuffer`/`Atomics` для синхронных вызовов, kill switch при падении движка.

**Варианты для места брокера:** (а) в потоке движка — тогда `GetCashBalance`/`GetOpenOrders`/`GetHistory` отвечать некому: поток занят `Atomics.wait`-ом самого себя; пришлось бы требовать от брокера заранее заполненное зеркало и запрещать историю от брокера. (б) в главном потоке CLI — как в плане; но при `--debug inspector` движок — отдельный процесс, и общей памяти с главным потоком нет. (в) отдельный transport-воркер, который создаёт тот, кто может: родитель engine-воркера (главный поток) в обычном режиме, сам процесс движка при inspector.

**Решение:** (в). Один и тот же `transport-worker.mjs`, одна и та же пара портов (`eventPort` для событий/данных/команд, `syncPort` + `SharedArrayBuffer` для SyncBridge); адаптер в движке не знает, кто создал транспорт. Kill switch — обязанность создателя транспорта: `runEngineJob` при выходе воркера без `done` шлёт `killSwitch` и ждёт до 15 с.

**Ордера:** `PlaceOrder/UpdateOrder/CancelOrder` возвращают `true` немедленно, исход — событиями (`Invalid` при `false`/исключении). Это семантика асинхронных брокеров LEAN и единственная совместимая с однопоточным движком: синхронный ответ потребовал бы SyncBridge на каждый ордер и блокировал бы шаг на сетевой round-trip. Следствия закреплены в движке: `NodeBrokerageTransactionHandler` обрабатывает запросы в момент подачи (без ожидания пула), `MarketOrderFillTimeout = 0` (LEAN-овское ожидание заполнения 5 с убило бы event loop, через который заполнение и приходит). Для стратегии: `onOrderEvent` всегда на следующем шаге, `marketOrder(...).status` сразу после вызова — `Submitted`/`New`, не `Filled`.

**Данные:** брокер — тот же `LeanDataProvider`-контракт (ADR-13); из транспорта пуши идут через `RemoteEngine` с батчингом за оборот event loop и transfer `Float64Array`. `--data-provider-live` при желании заменяет данные брокера (например, paper-торговля на чужом фиде через реальный брокер).

## ADR-15. Оптимизатор — порт на JS поверх пула воркеров движка; инструменты данных — в wasm

**План (§9, фаза 9):** `optimize` — порт Grid/Euler из `QuantConnect.Optimizer` на TS с пулом воркеров; `data generate` и `data download` — код LEAN (RandomDataGenerator, LeanDataWriter) в wasm.

**Оптимизатор.** Альтернатива — запускать `LeanOptimizer` C# внутри wasm и оттуда вызывать бэктесты — упирается в однопоточность: оптимизатор LEAN ждёт результаты из других процессов и держит пул параллельных бэктестов, а в одном wasm-экземпляре живёт один движок. Поэтому стратегии и оркестрация портированы на JS (`lib/optimizer`, построчно по C#), а бэктесты — обычные `runBacktest` в worker-потоках, по одному wasm на бэктест. Формат выхода — lean-cli/`Optimizer.Launcher` (`optimizer-config.json`, `log.txt` с теми же фразами, папка на бэктест с `algorithm-id = backtestId`). `decimal` заменён округлением к точности `min`/`step`. `OptimizationAnalysis` (кластеры/срезы) не портирован — lean-cli его не показывает.

**Инструменты данных.** `RandomDataGenerator` и `LeanDataWriter` — это бизнес-логика LEAN с форматами файлов, её переписывать на JS не стоит; они компилируются в `Lean.Node` (ToolBox-исходники включены в csproj без консольной программы) и вызываются `[JSExport]`-ами в том же engine-воркере, что и бэктест, с временным конфигом (нужен только `data-folder`). Цена — два патча upstream под `IsBrowser()` (инлайн-запись вместо `Task.Run`, `MaxDegreeOfParallelism = 1`) и инициализация map/factor-провайдеров вручную (`EnsureProviders`), которую в движке делает `Engine.Run`. Источник данных для `download` — тот же `LeanDataProvider` с `getHistory`, контракт истории брокера фазы 8: один тип модуля для live-фида, истории брокера и загрузки данных.

**build.** `quantlean build` — тонкая обёртка над `dotnet publish` + `scripts/gen-api.mjs`; собрать runtime можно только из checkout с `lean/upstream` (npm-пакет исходников LEAN не несёт), поэтому команда проверяет наличие `Lean.Node.csproj` и `upstream/Common/QuantConnect.csproj` и подсказывает `scripts/apply-patches.mjs`.

## ADR-16. Рантайм внутри npm-пакета, интерпретатор вместо AOT

**План (§9, фаза 10):** `npm install -g` даёт рабочий `quantlean` без .NET SDK; AOT как режим по умолчанию.

**Рантайм в тарболе.** Альтернативы — скачивать бандл в `postinstall` с GitHub Releases (ломается за прокси/офлайн, нужна инфраструктура релизов) или собирать на машине пользователя (нужен SDK — противоречит цели). Выбран тарбол с `runtime/` (20,7 МБ сжатый): один `npm install`, воспроизводимо, без сетевых шагов после установки. Цена — размер пакета и то, что `runtime/` собирается только на машине сопровождающего (`npm run build:runtime`), поэтому `prepack`-хук `scripts/check-dist.mjs` не даёт опубликовать пакет без рантайма или с устаревшими типами. `runtime/docs/*.xml` исключены: они нужны лишь ApiGen.

**Интерпретатор.** AOT (`RunAOTCompilation=true`) отложен: публикация удлиняется с ~2 минут до десятков минут и требует Emscripten-тулчейна, `dotnet.native.wasm` вырастает многократно (пакет >100 МБ), а выигрыш на реальных стратегиях не измерен — узкое место бэктеста сейчас мост JS↔C# на каждый `onData`, а не исполнение IL. Старт воркера 250 мс и прохождение всего регрессионного корпуса на интерпретаторе зафиксированы в 05-worklog. Решение пересматривается, когда появятся измерения: переключатель — свойство csproj в `quantlean build`, формат пакета не меняется.

**Типы.** Глобалы LEAN доступны редактору через `node_modules/quantlean` → symlink на установленный пакет (делает `init`) и `"types": ["quantlean/types/globals"]` в `tsconfig.json` проекта; в рантайме symlink не нужен.

## ADR-17. research — REPL на wasm в процессе CLI; report — шаблон LEAN + SVG на JS; object-store и library — без движка

**research.** План: «Node REPL с теми же глобалами и `QuantBook`». Варианты: (а) Jupyter-ядро (tslab) — вне объёма; (б) REPL в основном потоке с wasm — выбран: `bootRuntime` работает в любом потоке, `installGlobals` даёт те же глобалы, что у стратегии, QuantBook — C#-объект через мост. Цена: `Research/*.cs` компилируются в Lean.Node (не ссылка на проект — он тянет Plotly.NET/F#), патч QuantBook под `IsBrowser()`, системные обработчики Node передаются через конфиг (QuantBook строит их по `Config`), явный `process.exit` (рантайм держит таймеры). TypeScript в REPL — через тот же Babel-транспилятор, что грузит стратегии; `await` в строке — async-обёртка без сохранения объявлений.

**report.** План: «HTML строится на JS из результата LEAN». Чтобы отчёт выглядел как у lean-cli, взяты сами `template.html`/`report.css` LEAN (Apache-2.0, NOTICE в `lib/report/assets`), а PNG matplotlib заменены inline-SVG в тех же `<img src>`. Формулы KPI — по `ReportElements/*`; `PortfolioLooper` (мини-движок, восстанавливающий портфель по ордерам и истории цен для плеча/экспозиции/распределения активов) не портирован — вместо него серии, которые движок уже пишет в результат (`Portfolio Margin`, `Exposure`, `Assets Sales Volume`). Это отклонение задокументировано в 13.

**object-store / library.** Store — файлы `storage/` (раскладка `LocalObjectStore`, та же папка у движка), библиотека — npm-пакет в `package.json` проекта, который `ClientLoader` уже умеет резолвить; обе команды без движка и без сети (кроме `npm`).

## ADR-18. Консолидаторы из JS: `JsConsolidator` для «с нуля», подкласс LEAN-консолидатора для «поверх», `ref`-параметры как в pythonnet

PLAN.md §4.3 называл обёртку `JsConsolidator`. По ADR-9 подклассы делаются эмиссией, поэтому консолидатор *поверх существующего* (`class X extends QuoteBarConsolidator` с `update`/`scan`) работал и раньше — кроме вызова `aggregateBar(ref workingBar, data)`: методы с `ref`-параметрами резолвер отвергал (поддерживались только `out`). Теперь `ref` ведёт себя как в pythonnet: значение передаётся, а возвращается в кортеже результата (`[this.pending] = this.aggregateBar(this.pending, data)`); в `.d.ts` такие методы возвращают `[T]`.

Консолидатор *с нуля* — `JsConsolidator : WindowBase<IBaseData>, IDataConsolidator` в `Api/JsBases.cs`, зеркало `PythonConsolidator`: записываемые `consolidated`/`workingData`/`inputType`/`outputType`, виртуальные `update`/`scan`/`reset`/`dispose`, событие `dataConsolidated` и публичный `onDataConsolidated(bar)` (заполняет окно до события, `consolidated` — после, как `ConsolidatorBase`). Прямая реализация интерфейса, а не наследование `ConsolidatorBase`: у того `WorkingData`/`InputType`/`OutputType` — абстрактные get-only свойства, и override не может добавить сеттер, а JS-классу удобно писать `this.workingData = bar` (так делает и Python-пример). Зарегистрированный на индикаторе (`registerIndicator(symbol, sma, consolidator)`) такой консолидатор работает как любой `IDataConsolidator`.

## ADR-19. Импорт датасетов: разбор общепринятых форматов на JS, запись — только через `LeanDataWriter`

Пользователь попросил принимать датасеты не в раскладке LEAN, а в CSV, JSON и Parquet. Альтернативы: (а) собственный писатель zip/CSV LEAN на JS; (б) конвертер в `getHistory`-провайдер; (в) разбор на JS и запись существующим путём `download` (`WriteData` → `LeanDataWriter`). Выбрано (в): масштаб цен, имена файлов, часовой пояс данных, слияние с существующими файлами и все частные случаи (`Hour`/`Daily` в одном файле на символ, интрадей по дням, tick-файлы) остаются у LEAN и совпадают с `download` побайтно; JS отвечает только за то, чего в LEAN нет — чтение форматов и нормализацию колонок/времени. (а) дублировала бы `LeanData.GenerateLine`/`GenerateZipFilePath` со всеми ответвлениями по типам бумаг, (б) требовала бы от пользователя писать модуль ради файла.

Правила нормализации — минимальные и предсказуемые: роли колонок по нормализованному имени с явным `--map`, вид данных из колонок с явным `--data-type`, время без смещения — настенные часы часового пояса *данных* символа (так дневная дата «2013-10-07» из Yahoo-выгрузки ложится на тот же день, что в файлах LEAN; UTC-метки Unix/`Z`/`Date` Parquet — абсолютны). Скорректированные ряды (`Adj Close`) намеренно игнорируются: LEAN корректирует цены factor-файлами, импорт их не создаёт и это документировано как ограничение. Parquet — `hyparquet` (чистый JS, без нативных зависимостей, подходит для `npm install -g` без toolchain), не `parquetjs`/`duckdb`.

Дополнение (сжатие, Excel, JSONL, потоковый режим): чтение файлов — асинхронный итератор пачек `readBatches`, одинаковый для всех форматов, чтобы память была ограничена `--batch-rows`, а не размером файла; запись — теми же пачками (`Overwrite` только для первой пачки символа, дальше `Merge`). Excel читается собственной читалкой Office Open XML поверх уже имевшегося zip-кода: обе библиотеки npm (`xlsx` 0.18.5, `exceljs`) приносят незакрытые security-advisory и мегабайты зависимостей, а чтение ячеек — небольшая задача; даты Excel не имеют пояса и проходят как `WallClock`, то есть по тем же правилам, что строки без смещения. `.gz` — `zlib` в том же потоке; только над текстовыми форматами.

## ADR-20. Testnet — настройка брокера, а не режим CLI; строка шага — из того потока, который держит цикл

Песочница биржи отличается от боевого контура только адресами и ключами, поэтому она выражена через уже существующий механизм `static options`: класс объявляет `static testnet = true` (и, по желанию, `static endpoints`), а CLI добавляет неявную булеву настройку `testnet` с обычным порядком флаг → env → lean.json. Отдельный «режим» в `LIVE_BROKERAGES`/конфиге движка не нужен: LEAN не знает о песочницах, для него это тот же `JsBrokerage`. Флаг `--testnet` у брокера без объявленной песочницы — ошибка, а не молчаливое игнорирование: пользователь должен точно знать, куда уйдут ордера. Paper-брокер исключён по той же причине.

`--verbose` стал сигналом жизни всех трёх контуров. В бэктесте поток wasm целиком занят циклом `AlgorithmManager`, и JS не получает управления до конца прогона, поэтому строка шага печатается из C# (`NodeBacktestingResultHandler` поверх `ProcessSynchronousEvents`, вызываемого из цикла на каждой порции данных). В paper/live цикл двигает `LiveDriver` на JS, и строка печатается там из состояния `LiveStep()`. Общий ключ `step-log`/`step-log-interval` в конфиге, а не фильтр вывода: уровень `Trace` и так виден, лишние строки без запроса не нужны.

## ADR-21. Одно правило разрешения имени файла для загрузчика и CLI

Babel-загрузчик (ADR-10) принимал только точное имя, имя плюс расширение и `index.*` папки, а CLI искал `modules/*.brokerage.*`, `modules/*.data.*` и `config/*.config.*` своими списками расширений. Стратегия, написанная «как для tsc» (`import './util.js'` при файле `util.ts`) не грузилась, а поведение зависело от того, кто искал файл. Решение — модуль `lib/loader/resolve.mjs` со списком-кандидатом `GET_EXT_VARIANTS_FN` из `@backtest-kit/cli` (barrel → как написано → без расширения; расширения `.cjs .mjs .ts .tsx .mts .cts .js .jsx .json`), через который проходят все поиски файлов: ClientLoader, конфиги, модули брокера/данных, файл стратегии в `backtest <file>` и Node-хук `require`. Порядок взят из backtest-kit целиком, включая приоритет barrel-папки над одноимённым файлом, чтобы проекты переносились между инструментами без правок; отступление одно — отбрасывается только известное расширение, иначе `data.v2` искалось бы как `data`.

Хук Node (`Module._extensions['.ts']` + повтор `_resolveFilename` по вариантам) добавлен, чтобы код, который ClientLoader не исполняет сам (зависимости из `node_modules`, `createRequire`), видел TypeScript так же. Он идемпотентен и ставится конструктором загрузчика, т. е. только внутри процессов CLI.


## ADR-22. Одно имя `quantlean` для пакета, команды, переменных окружения и маркеров

**Контекст.** Имя проекта участвует в разрешении модулей (алиасы загрузчика `import ... from 'quantlean'`, `'quantlean/live'`, ссылка `node_modules/quantlean` для типов, `"types": ["quantlean/types/globals"]` в шаблоне `tsconfig.json`, путь глобальной установки в `runtime-path`), в имени команды, переменных окружения, папке пользовательского конфига и внутренних маркерах моста. Пока пакет не опубликован, смена имени ничего не стоит; после публикации каждое второе написание пришлось бы поддерживать как алиас.

**Решение.** Ровно одно имя, без алиасов: пакет `quantlean`, команда `quantlean` (`bin/quantlean.mjs`), переменные `QUANTLEAN_HOME`, `QUANTLEAN_RUNTIME`, `QUANTLEAN_DOTNET`, `QUANTLEAN_BROKERAGE_SETTINGS`, папка `~/.quantlean`, маркеры `Symbol.for('quantlean.handle')` и т. п., тексты help и ошибок, документация, README примеров, `PLAN.md`. Загрузчик разрешает `quantlean`, `lean` и `AlgorithmImports` (написание из Python-алгоритмов LEAN); `LIVE_ALIASES` в `lib/live/exports.mjs` — один объект `{ 'quantlean/live' }`, который расставляют все места подстановки вместо копий литерала. Корневые `index.mjs`/`types.d.ts` — реальный вход пакета: из `import('quantlean')` вне стратегии доступны `LeanDataProvider`, `LeanBrokerage`, `readZipEntries`, `readLeanCsv`, `LIVE_EXPORTS`, `name`, `version`.

**Последствия.** Переименование до публикации проведено по всему репозиторию (код, тесты, docs, примеры, комментарии C# и патча, `PLAN.md`); в репозитории не остаётся второго написания имени, которое пришлось бы объяснять или поддерживать. Будущая смена имени — такая же сквозная замена, пока нет опубликованной версии.

## ADR-23. Готовый wasm — в npm-тарболе; собирает CI, а не пользователь

**Контекст.** У пользователя пакета нет .NET SDK и workload `wasm-tools`; сборка рантайма занимает минуты и требует патченного клона LEAN (`lean/upstream`, в репозитории его нет — `.gitignore`).

**Решение.** `runtime/` (dotnet.js, dotnet.native.wasm, сборки LEAN) входит в `files` пакета и попадает в тарбол с машины, где он собран; `scripts/check-dist.mjs` (`prepack`) отказывается паковать без него. `.github/workflows/ci.yml`: job `build` ставит .NET по `global.json`, кэширует `lean/upstream` по `lean/patches/UPSTREAM` и патчам, делает `npm run build:runtime`, `npm pack`, публикует артефакты `runtime` и `npm-tarball`; job `test` (матрица cli, live, bridge, regression-smoke, dist, examples) скачивает артефакт рантайма вместо повторной сборки; job `publish` по тегу `v*` делает `npm publish --provenance` из того же тарбола. `.npmignore` страхует `files` от случайных исключений (`docs/`, `scripts/`, `tests/`, `examples/`, `lean/`, `runtime/docs/`).

**Альтернативы.** Сборка wasm в `postinstall` — отвергнута (SDK у пользователя нет); скачивание рантайма с GitHub Releases в `postinstall` — отвергнуто (офлайн-установка, доверие, лишняя точка отказа); хранить `runtime/` в git — отвергнуто (20 МБ бинарей на каждый коммит).

## ADR-24. `examples/` — исполняемая документация CLI

**Контекст.** Нужны примеры backtest/paper/live-проектов, по которым другой агент напишет документацию, и которые покрывают все команды и флаги CLI.

**Решение.** Каждый пример — обособленный workspace с `package.json` (`"quantlean": "file:../.."`), `README.md` на английском, `main.ts`, `config.json`, `tsconfig.json`. README — это и инструкция, и тест: `tests/examples/examples.test.mjs` копирует пример, исполняет ```bash-блоки README по порядку и проверяет директивы `<!-- test: expect /regex/ -->`; `<!-- test: network -->` — только при `QC_EXAMPLES_NETWORK=1`, `<!-- test: skip -->` — никогда (нужен аккаунт биржи или отладчик). Второй тест разбирает `quantlean --help` всех команд и требует, чтобы каждая команда и каждый флаг встречались хотя бы в одном README (включая индекс `examples/README.md`), — так примеры не отстают от CLI. Адаптеры данных (Yahoo Finance, Binance Vision) и шаблон REST-брокера лежат в примерах, а не в пакете: это образцы для копирования в `modules/`, а не поддерживаемые интеграции.

**Последствия.** Новый флаг CLI без примера ломает `tests/examples`; примеры запускаются и в CI (матрица `examples`, без сетевых блоков).

## ADR-25. Бэктест выполняется шагами, чтобы handle'ы прокси освобождались

**Контекст.** Время жизни managed-объектов, видимых из JS, определяется сборщиком мусора V8: `Map<handle, WeakRef<proxy>>` плюс `gc()` и освобождение пустых `WeakRef` (06-bridge). Бэктест шёл одним синхронным вызовом `RunBacktest()`. По спецификации ECMAScript цель `WeakRef`, созданного или разыменованного в текущей job, остаётся живой до конца job (KeepDuringJob, `ClearKeptObjects`); проверено на Node 22: в одной job после `gc()` 0 из 1000 `WeakRef` пусты, в следующей — 1000 из 1000. Значит, за весь бэктест не освобождался ни один handle, а sweep каждые 20 000 прокси только тратил время на `gc()`. Для минутных алгоритмов это укладывалось в память; `RegressionAlgorithm` с тиковым SPY (2,7 млн срезов) падал по памяти — единственная запись в `known-failures.json`.

**Варианты.** (1) Детерминированное освобождение по окончании каждого колбэка — ломает любую стратегию, сохраняющую прокси в поле (`this.spy = addEquity(...).symbol`), без способа отличить сохранённый прокси от временного. (2) Подсчёт ссылок — в JS невозможен. (3) Дать V8 границу job: выполнять движок порциями. Выбран (3): инфраструктура уже есть — патч `AlgorithmManager.RunAsync` с `WaitForDataAsync` и гейт `LiveRuntime` (ADR-12).

**Решение.** `NodeBacktestSynchronizer : Synchronizer` каждые `backtest-step-slices` срезов (по умолчанию 2000) отдаёт `null`-срез, цикл паркуется; `BacktestRuntime` (`Start`/`Step`/`State`, зеркало `LiveRuntime`) отпускает гейт на каждый шаг; экспорты `BacktestStart`/`BacktestStep`/`BacktestState`, прежний `RunBacktest` — тот же контур, прогнанный до конца одним вызовом (для скриптов без JS-алгоритма). Хост между шагами делает `setImmediate` и `bridge.collect()` (sweep при ≥ 5000 новых прокси с прошлого раза); sweep внутри job убран. `LiveDriver.step` тоже зовёт `collect()` — live-сессии раньше текли по той же причине. Поток данных не меняется: `null`-срез не доходит до алгоритма, граница шага не привязана к дням.

**Последствия.** Память бэктеста ограничена живыми прокси, а не числом срезов; `RegressionAlgorithm` снят из `known-failures.json`; `tests/bridge` проверяет, что handle'ы освобождаются между шагами, а удержанные прокси остаются валидными. Цена — переключение в event loop каждые 2000 срезов (микросекунды) и `gc()` на каждые 5000 прокси.
