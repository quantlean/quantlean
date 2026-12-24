# Разработка через тесты

## Принцип

Эталон правильности — сам LEAN. В репозитории LEAN есть готовый регрессионный корпус, и порт обязан его проходить:

1. **`Algorithm.CSharp/*.cs`** — 788 регрессионных алгоритмов (на коммите `b07eecfc`; в PLAN.md указано 727 — цифра устарела). Каждый реализует `IRegressionAlgorithmDefinition` (`Common/Interfaces/IRegressionAlgorithmDefinition.cs`):
   `ExpectedStatistics` (словарь «Total Orders», «Sharpe Ratio», «End Equity», …), `Languages`, `DataPoints`, `AlgorithmHistoryDataPoints`, `AlgorithmStatus`, `CanRunLocally`, `CustomConfigurations`. Пример: `Algorithm.CSharp/BasicTemplateAlgorithm.cs:93`.
2. **`Algorithm.Python/*.py`** — Python-версии. Ожидаемой статистики в них нет: у 344 C#-алгоритмов в `Languages` указан `Language.Python`, и одноимённый `.py` обязан дать те же `ExpectedStatistics` из C#-файла. Пара «`X.cs` + `X.py`» — готовый эталон для порта на TypeScript: числа берутся из C#, код переносится с Python (правила переноса — PLAN.md §8).
3. **Харнес в `Tests/`:** `Tests/RegressionTests.cs` собирает все алгоритмы по языкам (`GetRegressionTestParameters`), для каждого вызывает `AlgorithmRunner.RunLocalBacktest(...)` (`Tests/AlgorithmRunner.cs`), который сравнивает фактическую статистику с ожидаемой построчно (строковое сравнение, `AssertAlgorithmState`), а тест дополнительно сверяет `DataPoints` и `AlgorithmHistoryDataPoints` (если не `-1`). Данные — папка `Data/` репозитория.

Этот харнес перенесён на vitest один в один. Любое изменение в движке/мосте/CLI проверяется прогоном корпуса; порт стратегии на TS считается готовым, когда её статистика совпадает с C#-эталоном.

## Что перенесено

| LEAN (`Tests/`) | quantlean |
|---|---|
| `GetRegressionTestParameters` (рефлексия по `Algorithm.CSharp`) | `[JSExport] RegressionCatalog()` (`Lean.Node/Testing/RegressionCatalog.cs`) → `scripts/gen-regression-catalog.mjs` → **`tests/regression/catalog.json`** (788 записей; генерируется из сборок, обрабатывает наследование определений). Перед инстанцированием инициализируются map/factor-провайдеры, как в `TestGlobals.Initialize()`: конструкторы алгоритмов создают `Symbol`. |
| `AlgorithmRunner.RunLocalBacktest` | `tests/regression/helpers.mjs: runRegressionCase()` — конфиг как в раннере: `setup-handler` → `NodeSetupHandler`, `result-handler` → `Testing.RegressionResultHandler` (`RunResultsAnalysis=false`, фиксирует runtime error), `data-monitor` → `NullDataMonitor`, `fundamental-data-provider` → `TestFundamentalDataProvider`, плюс `CustomConfigurations` алгоритма. Запуск — `lib/engine/backtest.mjs` в отдельном `worker_thread`, один wasm на прогон. |
| `AssertAlgorithmState` | `compareRun()` — статус, `hasRuntimeError` при ожидаемом `Completed`, каждый ключ `ExpectedStatistics` строкой (нормализация `-0`→`0`), `DataPoints`, `AlgorithmHistoryDataPoints`. `OrderListHash` не сверяется: C#-харнес считает его по собственному логу ордеров. |
| `RegressionTests.AlgorithmStatisticsRegression` для `Language.CSharp` | **`tests/regression/csharp.test.mjs`** — доказывает верность самого порта движка (алгоритм на C#, движок в wasm) |
| то же для `Language.Python` | **`tests/regression/typescript.test.mjs`** (фаза 3+) — для каждой пары `X.cs + X.py` запускается `tests/parity/X/main.ts`, ожидания из C# |

## Как запускать

```bash
npm run catalog                                   # пересобрать tests/regression/catalog.json (после смены коммита upstream)
npm test                                          # QC_REGRESSION=smoke — 20 представительных алгоритмов
QC_REGRESSION=all npm test                        # весь корпус (768 локально запускаемых)
QC_REGRESSION=python npm test                     # только алгоритмы с Python-двойником (344)
QC_REGRESSION=BasicTemplateAlgorithm,HistoryAlgorithm npm test
QC_REGRESSION='/Option.*Regression/' npm test
QC_JOBS=4 ...                                     # параллельных воркеров движка (по умолчанию min(cpu, 8))
QC_INCLUDE_KNOWN=1 ...                            # запускать и алгоритмы из known-failures.json
```

Артефакты каждого прогона: `tests/.runs/<lang>/<Name>/` — `engine.log` (лог движка), `packets.json` (пакеты, кроме результата), `verdict.json` (вердикт и расхождения), `config` (конфиг, переданный движку) и файлы результата LEAN (`<Name>.json`, `-order-events.json`, `-log.txt`).

`QC_SHARD=i/n` (оба набора регрессии) — i-я из n детерминированных частей выборки (сортировка по имени, по кругу): так CI гонит весь корпус параллельными job, не урезая его ([12-distribution.md](12-distribution.md)).

## TypeScript-порты (`tests/regression/typescript.test.mjs`)

Аналог ветки `Language.Python` в `RegressionTests.cs`: для каждой папки `tests/parity/<Name>/main.ts` берётся запись каталога `<Name>` и её `ExpectedStatistics` из C#; алгоритм исполняется через мост (`lib/engine/algorithm-loader.mjs`), сравнение — тем же `compareRun`. Порт — перевод `Algorithm.Python/<Name>.py` по таблице PLAN.md §8 и дополнениям в 06-bridge.md. Запуск: `node_modules/.bin/vitest run tests/regression/typescript.test.mjs` (`QC_REGRESSION=Name1,Name2`, `QC_BRIDGE_TRACE=1` для диагностики перегрузок). Артефакты — `tests/.runs/typescript/<Name>/`.

Порты с JS-подклассами (06-bridge.md): `AddAlphaModelAlgorithm` (`extends AlphaModel`), `CustomDataRegressionAlgorithm` (`extends JsData`, удалённый CSV), `CustomWarmUpPeriodIndicatorAlgorithm` (`extends JsIndicator`, в т.ч. `warmUpIndicator` и 360 точек истории) — статистика совпадает с C# по всем ключам.

Как порты появляются (черновик транслятором → `tsc` → прогон → правка) и чем корпус отличается от ручных портов — [08-parity-corpus.md](08-parity-corpus.md). `tsconfig.json` в корне включает `tests/parity/**`, так что `node_modules/.bin/tsc -p tsconfig.json` — первый фильтр для всего корпуса (0 ошибок обязательно до прогона).

`tests/bridge/bridge.test.mjs` — поведение моста, которое статистикой не проверить (исключение из JS → `RuntimeError` с текстом ошибки), на fixtures из `tests/bridge/fixtures/`. `HandleLifetimeAlgorithm` (5 дней SPY minute, `backtest-step-slices: 250`) проверяет время жизни handle'ов ([ADR-25](02-architecture-decisions.md)): после бэктеста живых handle'ов меньше четверти созданных прокси (без освобождения между шагами их было бы столько же, сколько прокси), а удержанный стратегией бар первого среза валиден в `onEndOfAlgorithm`; итог бэктеста с JS-алгоритмом содержит `steps`, `slices`, `createdProxies`, `liveHandles`.

`tests/bridge/http.test.mjs` — HTTP из wasm: синхронный помощник (`requestSync`: GET/POST, статусы ошибок как ответы, сетевые ошибки и таймауты как исключения, выживание воркера), `downloadSync` (basic-auth, пустое тело + строка лога при ошибке), `HttpClient.SendAsync(...).Result` через `NodeHttpHandler` (экспорт `TestHttp`), `TestDownload`, managed SHA3-256 против `node:crypto`, и `this.download(...)` из стратегии в engine-воркере. Эхо-сервер живёт в отдельном потоке (`tests/bridge/helpers/echo-server.mjs`): поток, ждущий ответ, заблокирован `Atomics.wait`. Fixture `CustomConsolidatorAlgorithm.ts` (порт `CustomConsolidatorRegressionAlgorithm.py`, у которого нет C#-эталона) проверяет три способа собрать консолидатор: число баров каждого (6 дневных в 15:10, 3 двухдневных, 41 часовой, 1 пятидневный), SMA на кастомном консолидаторе, окно `JsConsolidator`, ордера.

## Стабильный рантайм для длинных прогонов

`dotnet publish` переписывает `AppBundle` на месте; воркеры, стартующие в этот момент, падают на загрузке `dotnet.js` (первый полный прогон дал 488 ложных `Crashed`). Для длинных прогонов рантайм копируется (`cp -r lean/Lean.Node/bin/Release/net10.0/browser-wasm/AppBundle tests/.runs/runtime-snapshot`) и указывается через `QUANTLEAN_RUNTIME=…/runtime-snapshot`; сборка продолжается независимо.

## Конфигурация прогона

Харнес повторяет `AlgorithmRunner.RunLocalBacktest`: `RegressionResultHandler` (без `ResultsAnalyzer`), `NullDataMonitor`, `TestFundamentalDataProvider`, `regression-test: true`, `debug-mode: true`, `customConfigurations` алгоритма поверх. Параметры алгоритма — `{"ema-fast": 10, "ema-slow": 20}` из `Launcher/config.json` (на них опирается `ParameterizedAlgorithm`). Удалённые кастомные данные (`CustomDataRegressionAlgorithm`, `ConsolidateRegressionAlgorithm` и др.) качаются с внешних URL через хост (ADR-7) и кэшируются в `./cache/data` — прогон требует сети при первом запуске.

Рабочий каталог: харнес LEAN запускается из `Tests/bin/<Configuration>`, и несколько алгоритмов на это опираются (`FillForwardStrictEndTime*RegressionAlgorithm` читают `../../TestData/<Name>.zip`, `PersistentCustomDataUniverseRegressionAlgorithm` — `../../../Tests/TestData/daily-stock-picker-backtest.csv`). NODERAWFS разрешает относительные пути от `process.cwd()`, поэтому `runRegressionCase` делает `process.chdir(lean/upstream/Tests/bin/Debug)` (vitest по умолчанию использует пул `forks`, где `chdir` разрешён); все остальные пути харнеса абсолютные, кэш загрузок закреплён `cache-location` = `<repo>/cache`.

Поиск алгоритма по имени: `Composer` видит только публичные типы, а `Loader` LEAN перебирает `Assembly.GetTypes()`, поэтому `NodeSetupHandler` после `Composer` ищет и среди `internal`-классов (`WarmupMinuteResolutionRegressionAlgorithm`, `BacktestingBrokerageRegressionAlgorithm`).

Артефакты каждого кейса — в `tests/.runs/<lang>/<Name>/`: `engine.log` (все строки лога LEAN), `packets.json`, `verdict.json` (список расхождений), `config`, результат бэктеста `<Name>.json`.

## Известные расхождения

`tests/regression/known-failures.json` — `{ "CSharp": { "Name": "причина" }, "TypeScript": {...} }`. Алгоритмы из списка по умолчанию помечаются `skip` с причиной в имени теста, чтобы прогон оставался зелёным, а пробелы — видимыми. Правило: запись добавляется только с диагнозом (почему расходится, что нужно для исправления) и удаляется, как только тест проходит.

## Таймауты и зависания

Таймаут одного кейса — 25 минут (`runRegressionCase`), теста vitest — 30. По завершении воркер движка всегда уничтожается (`worker.terminate()`): таймеры LEAN в однопоточном wasm иначе держат процесс живым.

## Тесты CLI и загрузчика (`npm run test:cli`, `tests/cli/`)

- `args.test.mjs` — парсер команд без побочных эффектов (мс).
- `client-loader.test.mjs` — ClientLoader на fixtures `tests/cli/fixtures/workspace` с библиотекой-заглушкой вместо wasm: `.env`, `config/*.config.ts`, алиасы папок, циклы, TSX, выбор класса стратегии, варианты разрешения имени файла (`.js`→`.ts`, barrel-index, `.mjs/.cjs`) и Node-хук `require` для `.ts` (мс).
- `cli.test.mjs` — реальный движок во временной папке (`fs.mkdtemp`), `QUANTLEAN_HOME` указывает на временный каталог, чтобы не трогать `~/.quantlean`; сценарий приёмки фазы 5 целиком, ~30 с. Тесты файла зависят друг от друга по порядку (init → create-project → backtest → logs), поэтому запускать файл целиком, а не `-t`.
- Если `--debug inspector`-тест падает с текстом статистики вместо `Debugger listening` — порт 9229 занят зависшим `process-host.mjs` от предыдущего прерванного запуска: `pkill -f process-host.mjs`.

## Тесты live-контура (`npm run test:live`, `tests/live/`)

- `replay.test.mjs`, фикстура `tests/live/fixtures/replay-project` (`main.ts` — `ReplayParity`, `modules/replay.data.ts` — провайдер replay на ручных часах). Две части:
  1. Паритет через API движка (`runEngineJob`): бэктест 2013-10-07…11 и live-replay того же периода параллельно в двух воркерах. Сравниваются строки `Debug` стратегии: `Fill <id> <utc> <qty> @ <price> fee=<fee>` (11 штук), `Scheduled <time> price=<price>` (5), `End <time> equity= cash= fees= qty=`. Плюс `Total Orders` из status-файла `<id>.json`, пакеты `OrderEvent`/`LiveResult`, `<id>-log.txt`.
  2. CLI во временном workspace (`quantlean init`, копия фикстуры): `live stop` без деплоя — ошибка; `live deploy --brokerage "Paper Trading" --data-provider-live replay -d` с `QC_REPLAY_HOLD=1` и `QC_REPLAY_END=2013-10-08` (замороженные часы после последнего бара), затем `live submit-order`, `live liquidate`, `live command` (AddSecurityCommand) и `live stop` через файлы команд; проверяется `result-*.json`, `End 2013-10-08T16:00:00` в логе (`onEndOfAlgorithm` по ручным часам), исчезновение `pid`, статистика в `detached.log`; `logs --live`.
- Время: ~50 с на 4 CPU (replay 5 дней SPY minute — 4583 слота баров, 4619 шагов, ~15 с). Переменные провайдера: `QC_REPLAY_START`, `QC_REPLAY_END` (UTC-полночь календарного дня биржи), `QC_REPLAY_HOLD`.
- `afterAll` убивает отвязанный процесс движка, если `pid` остался, — иначе он держал бы workspace.
- `brokerage.test.mjs` (фаза 8), фикстура `tests/live/fixtures/sim-project` (`main.ts` — `SimLive` на тиках BTCUSD, `modules/sim.brokerage.ts` — симулятор биржи в transport-воркере). API: сценарий `disconnect:3500:1000` за 7 с — Submitted/Filled market-ордера, Submitted/UpdateSubmitted/Canceled limit-ордера, `BrokerageDisconnect`/`BrokerageReconnect`, латентность тиков (медиана ≤ шаг + 50 мс, максимум ≤ 2.5 с), `Total Orders` = 2; `disconnect:1500:never` с дедлайном 2 с → runtime error; `connect()` с ошибкой → деплой не стартует. CLI: `--help` с флагами брокера, `deploy --brokerage "Sim Exchange" -d`, `submit-order` Crypto/coinbase, `cancel-order`, `stop`. ~35 с.
- `bridge-unit.test.mjs` — SyncBridge между двумя потоками (ответ, ошибка, таймаут, пропуск просроченного ответа) и kill switch `LeanBrokerage` (cancel + liquidate) без движка.

## Фаза 9: optimize, data, build

- `tests/optimizer/strategies.test.mjs` — порт оптимизатора без движка: сетки/порядок/валидация, `Target`/`Constraint`, Grid и Euler (сходимость к оптимуму за несколько раундов), оркестрация с фейковым раннером (пул, падение бэктеста, ранний конец по `target-value`, формат журнала), round-trip `optimizer-config.json`.
- `tests/cli/optimize.test.mjs` — `quantlean optimize` на фикстуре `tests/cli/fixtures/param-sma` (SMA-тренд с параметрами `period`/`exit` на SPY sample-data): валидация, `--estimate`, Grid из трёх бэктестов по два параллельно (разные Sharpe, оптимум = максимум, `logs --optimization`), `--optimizer-config` с Euler и невыполнимым ограничением.
- `tests/cli/data.test.mjs` — `data generate` (валидация до движка; Daily Equity ×2 c seed → zip + map/factor + coarse; бэктест читает сгенерированный тикер) и `data download` (replay-провайдер с `getHistory` из `lean/upstream/Data` → zip в workspace побайтно равны источнику; бэктест стартового проекта на них; ошибки).
- `tests/cli/build.test.mjs` — `quantlean build`: `--help`, проверки исходников/SDK; полная сборка только с `QC_BUILD_TEST=1`.

## Фаза 10: дистрибутив

- `tests/dist/pack.test.mjs` (`npm run test:dist`, `QC_DIST_TEST=0` — пропуск): `npm pack --json` → `npm install -g --prefix <tmp>` → установленный `quantlean` с `PATH` без dotnet и без checkout: `--version`, `init`, `create-project`, `backtest`, `tsc --noEmit` проекта по типам установленного пакета, `live deploy` (Paper Trading + replay) до первого `Filled`, `live stop`. Проверяет также состав тарбола (есть `runtime/_framework/dotnet.js`, нет `runtime/docs/`, `lean/`, `scripts/`, `tests/`, `docs/`). Требует доступ к реестру npm (Babel). ~40 с.
- `scripts/check-dist.mjs` — prepack-проверка готовности пакета (запускается `npm pack`/`npm publish`, вручную — `npm run check:dist`).

## Примеры как тесты (`npm run test:examples`, `tests/examples/`)

`examples.test.mjs` ([ADR-24](02-architecture-decisions.md)): для каждого `examples/<name>` — копия во временную папку (без сгенерированных `backtests/`, `live/`, `data/`, `lean.json`), `"quantlean": "file:../.."` переписывается на абсолютный путь checkout, `QUANTLEAN_HOME` — отдельная папка; затем по порядку исполняются ```bash-блоки `README.md` (`bash -e`), и каждый блок с директивой `<!-- test: expect /regex/ -->` над ним должен выдать совпадение. `<!-- test: network -->` — блок исполняется только при `QC_EXAMPLES_NETWORK=1` (Yahoo, Binance), `<!-- test: skip -->` — никогда (отладчик, реальный ключ биржи). `QC_EXAMPLES=a,b` ограничивает набор. Второй `describe` собирает `quantlean --help` всех команд и подкоманд и требует, чтобы каждая команда и каждый флаг встречались хотя бы в одном README (включая индекс), что индекс ссылается на каждый пример и что имена начинаются с `backtest-|paper-|live-`. Время полного прогона без сети — около 5 минут (данные для crypto/forex/futures/universe генерируются `data generate`).

## Остаток фазы 5: research, report, object-store, library

- `tests/cli/tools.test.mjs` — object-store (CLI ↔ `this.objectStore` стратегии через `storage/`), library (`add ms` → стратегия импортирует пакет; локальная папка → `file:`; `remove`), report (отчёт последнего бэктеста: имя/описание из проекта, все плейсхолдеры, ≥12 SVG, KPI, параметры; `--overwrite`; `--pdf` через Playwright, если доступен), research (`--script` по датам, REPL через stdin с TS, ошибка импорта не роняет REPL). ~40 с.
