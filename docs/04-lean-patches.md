# Правки форка LEAN

База: `QuantConnect/Lean` @ `b07eecfc0dfcb1cf375acface16fa080288327cb`. Все правки условны на `OperatingSystem.IsBrowser()`; в обычном .NET поведение не меняется. Патчи лежат в `lean/patches/lean-browser.patch` (+ `lean/patches/UPSTREAM` с хэшем базового коммита) и генерируются из `lean/upstream` командой `node scripts/export-patches.mjs`; на чистый клон накладываются `node scripts/apply-patches.mjs` (клонирует upstream на нужный коммит, если его нет; `--check` — только проверка).

| Файл | Правка | Причина |
|---|---|---|
| `Common/Isolator.cs` | `ExecuteWithTimeLimit`: в браузере `codeBlock(); return true;` | `Task.Factory.StartNew` + монитор с `Thread.Sleep` — дедлок на единственном потоке. Используется в `Engine.Run`, `BacktestingSetupHandler.Setup`, `Loader`. |
| `Engine/Engine.cs` | конструктор: `Task.FromResult(StaticInitializations())` вместо `Task.Run`; цикл ожидания потоков (`Thread.Sleep`) пропускается | `.Result` на незавершённой задаче в однопоточном wasm — дедлок; потоков нет, ждать нечего. |
| `Engine/Results/BaseResultsHandler.cs` | поток `_updateRunner` не создаётся; `StopUpdateRunner` null-safe; добавлен `protected void DrainMessages()` | заменяет фоновый цикл `Run()` отправкой накопленных пакетов с основного потока. |
| `Engine/Results/BacktestingResultHandler.cs` | в конце `ProcessSynchronousEvents` — `DrainMessages(); Update();`; в `Exit()` после `SendFinalResult()` — `DrainMessages()` | прогресс/статусы/финальный результат доходят до хоста без потока результатов. |
| `Common/Util/Composer.cs` | конструктор: `LoadPartsFromLoadedAssemblies()` — обход `AppDomain.CurrentDomain.GetAssemblies()`; новый атрибут `[ComposerPluginAssembly]` | на диске нет сборок (`*.wasm` в бандле), `Directory.EnumerateFiles`/`Assembly.LoadFrom` неприменимы; `Parallel.ForEach` не нужен. |
| `Common/Data/DataMonitor.cs` | `Initialize()`: поток расчёта частоты запросов не стартует | `new Thread` → `PlatformNotSupportedException`. |
| `Common/Extensions.cs` + новый `Common/Util/ManagedMd5.cs` | `ToMD5()` и `GetMD5Hash()` в браузере считают MD5 управляемой реализацией (RFC 1321) | в browser-wasm `System.Security.Cryptography.MD5` бросает `CryptographicException: Cryptography_UnknownHashAlgorithm` (SHA-256 при этом есть). MD5 нужен для имени файла кэша удалённых кастомных данных (`RemoteFileSubscriptionStreamReader`) и `OrderListHash`; исключение там глоталось молча (`HandleRemoteSourceFile` → `return null` → «reader was empty»). |
| новый `Algorithm/IAlgorithmWrapper.cs`; `AlgorithmFactory/Python/Wrappers/AlgorithmPythonWrapper.cs` реализует его; `Engine/TransactionHandlers/BrokerageTransactionHandler.cs`, `Engine/Results/BacktestingResultHandler.cs`, `Engine/RealTime/BaseRealTimeHandler.cs`, `Engine/Engine.cs` | `as AlgorithmPythonWrapper` → `IAlgorithmWrapper` (`BaseAlgorithm`, `SignalExport`, `Execution`, `IsOnEndOfDay*Implemented`, `IDisposable`); в `BaseRealTimeHandler` обёртка проверяется до ветки `Language.CSharp` | движок жёстко знал только Python-обёртку: для JS-алгоритма (`AlgorithmJsWrapper`) `BrokerageTransactionHandler.Initialize` падал с `NullReferenceException`, а определение хуков конца дня шло рефлексией по типу обёртки. Не зависит от `IsBrowser()` — чистый рефакторинг, поведение Python не меняется. |
| `Engine/DataFeeds/SubscriptionUtils.cs` | `CreateAndScheduleWorker`/`ScheduleEnumerator`: в браузере `SynchronousProducerEnumerator<T>` вместо `EnqueueableEnumerator` + `WeightedWorkScheduler` | подписки FileSystemDataFeed и history-провайдера качались фоновыми воркерами с блокирующим `Wait()`; синхронный enumerator повторяет ту же логику (фильтр `ShouldEmitData`, обновление `PriceScaleFactor` по дате, `SubscriptionData.Create`). |

Не потребовали правок (проверено прогоном): `BacktestingTransactionHandler` (режим `SynchronousProcessing`), `BacktestingRealTimeHandler`, `Synchronizer`/`SubscriptionSynchronizer`, `ZipDataCacheProvider` (таймер живёт в event loop и гасится вместе с воркером), `LocalObjectStore`, `MarketHoursDatabase`/`SymbolPropertiesDatabase` (благодаря NODERAWFS), `OS.GetServerStatistics` (`Environment.MachineName` в wasm работает).

Заменены подклассами/заглушками в `Lean.Node` (без правок upstream):

| Класс в `Lean.Node` | Вместо | Причина |
|---|---|---|
| `Providers/NodeSetupHandler : BacktestingSetupHandler` | `ConsoleSetupHandler`/`Loader` | нет `Assembly.LoadFrom`; алгоритм создаётся по имени из загруженных сборок или фабрикой JS-обёртки |
| `Providers/NodeLeanManager : LocalLeanManager` | `LocalLeanManager` | базовый приводит `IApi` к `Api.Api` |
| `Providers/NodeJobQueue : IJobQueueHandler` | `JobQueue` | `AcknowledgeJob` делает `Console.Read()` — недоступно; `NextJob` делегируется в `JobQueue` |
| `Providers/NodeApi : IApi, IDownloadProvider` | `Api.Api` | облако QuantConnect не используется; члены — no-op (генерируется из `IApi.cs`), кроме `Download`/`DownloadBytes`: они идут в хост через `[JSImport] download` (синхронный HTTP, см. ADR-7). `NodeLeanManager.SetAlgorithm` регистрирует `NodeApi` как `RemoteFileSubscriptionStreamReader.SetDownloadProvider` |
| `Providers/NodeMessagingHandler : IMessagingHandler` | `Messaging` | пакеты уходят хосту JSON-ом через `[JSImport] onPacket`; фиксирует `RuntimeErrorPacket` |
| `Providers/NodeLogHandler : ILogHandler` | `ConsoleLogHandler` | строки лога — хосту через `[JSImport] log` |
| `Testing/RegressionResultHandler`, `Testing/NullDataMonitor`, `Testing/TestFundamentalDataProvider` | одноимённые классы из `Tests/` | нужны харнесу регрессионных тестов (см. 03-testing.md) |
