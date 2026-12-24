# Live-контур (фаза 7): шаговый цикл движка на PaperBrokerage

Цель фазы (PLAN.md §7): тот же `AlgorithmManager`, что и в бэктесте, работает в live-режиме без потоков — хост (Node) двигает его шагами, данные приходят из JavaScript, исполнение — `PaperBrokerage` LEAN. Критерий приёмки: replay исторических данных через live-контур даёт те же сделки и портфель, что бэктест того же периода; scheduled-события срабатывают по `ManualTimeProvider`; `quantlean live stop` завершает алгоритм через `onEndOfAlgorithm`. Проверяется `tests/live/replay.test.mjs` (`npm run test:live`).

## Как устроен цикл

В LEAN live-режим держится на потоках: `LiveSynchronizer` блокируется в `StreamData` до новых данных, `LiveTradingRealTimeHandler` крутит поток событий, `BaseDataExchange` — поток кастомных данных, `LiveTradingResultHandler` — поток отправки результатов, `DefaultBrokerageMessageHandler` — `Task.Run` + `Thread.Sleep` для реконнекта. В browser-wasm потоков нет, поэтому:

1. **Приостановка цикла без потока** ([ADR-12](02-architecture-decisions.md)). `AlgorithmManager.Run` стал обёрткой над `async Task RunAsync` (патч). Синхронизатор `NodeLiveSynchronizer` (Lean.Node, без правки `LiveSynchronizer`) повторяет правила эмиссии `LiveSynchronizer` (данные, изменения состава бумаг, time pulse, не реже раза в секунду часов), но вместо ожидания **возвращает `null`**. Цикл менеджера на `null` проверяет статус/ошибку и делает `await WaitForDataAsync()` — хук, который `LiveRuntime` ставит на `TaskCompletionSource`. Исполнение возвращается в JS, не раскручивая стек. `Engine.Run` тоже стал `RunAsync`: в браузере он `await`-ит `algorithmManager.RunAsync` напрямую вместо `Isolator.ExecuteWithTimeLimit`. Для обычного .NET поведение не меняется: `Run` зовёт `RunAsync(...).GetAwaiter().GetResult()`, а без хука `null`-срез трактуется как конец потока.
2. **Шаг.** `[JSExport] LiveStep()` (`Live/LiveRuntime.cs`): (1) отпустить гейт — цикл обрабатывает накопленные срезы и снова паркуется; (2) команды хоста, пришедшие пока цикл стоял (`NodeCommandHandler`), и `Transactions.ProcessSynchronousEvents()`; статус `Stopped` → гейт отпускается ещё раз, цикл выходит; (3) `NodeLiveRealTimeHandler.Tick(now)` — scheduled-события, попавшие между срезами, и после них снова `ProcessSynchronousEvents`, чтобы ордера исполнялись на том же баре, что в бэктесте; (4) `NodeLiveDataFeed.PumpCustomData()` — один проход по `BaseDataExchange` кастомных данных и юниверсов (патч `PumpOnce()`); (5) `NodeBrokerageMessageHandler.CheckDeadlines(now)`; (6) `NodeLiveResultHandler.Pump()` — пакеты и периодический `Update()` (патч: `private → protected`). В TypeScript-стратегии между шагами ничего не исполняется — тот же однопоточный контракт, что в бэктесте.
3. **Scheduled-события.** `LiveTradingRealTimeHandler.SetTime` в браузере вызывает `BacktestingRealTimeHandler.SetTime` (патч): события, наступившие к времени среза, срабатывают в той же точке цикла, что и в бэктесте (после `SetDateTime`, до `OnData`). `Tick(now)` на шаге добирает события между срезами (в реальном времени срезы идут не реже раза в секунду, так что это редкий случай).
4. **Часы.** Все live-компоненты читают время через `LiveClock` (`Live/LiveClock.cs`): реальное время или ручное (`[JSExport] LiveSetTime(ms)` → `ManualTimeProvider`). От `LiveClock` зависят синхронизатор (frontier после warmup), `NodeAggregationManager` (эмиссия баров по `Scan`), `NodeLiveRealTimeHandler`, `NodeLiveSetupHandler.GetUtcNow()` (патч `BrokerageSetupHandler`: `algorithm.SetDateTime(GetUtcNow())` — подписки начинаются с времени replay, а не с 2026 года) и `NodeBrokerageMessageHandler`.
5. **Остановка.** `LiveStop()` → `AlgorithmManager.SetStatus(Stopped)` + гейт → цикл выходит → `OnEndOfAlgorithm`, `Exit` всех хендлеров, финальный `LiveResultPacket`, `<id>.json`. Тот же путь у `QuitCommand` (`quantlean live stop`) — его исполняет `LocalLeanManager.Update()` в цикле или п.2 шага.

### Данные: JS-провайдер → `IDataQueueHandler`

`NodeLiveDataFeed : LiveTradingDataFeed` подставляет `NodeDataQueueHandler : IDataQueueHandler` (вместо `DataQueueHandlerManager`): `Subscribe(config)` → `IDataAggregator.Add(config, handler)` (как у любого брокера LEAN) + `[JSImport] dataSubscribe(json)` хосту; `Unsubscribe` зеркально. Хост пушит данные `[JSExport] PushTradeBars/PushQuoteBars/PushTicks(symbolId, double[], exchangeTime)` — плоские массивы (7/12/8 чисел на запись), `aggregator.Update(bar|tick)`. Агрегатор — `NodeAggregationManager : AggregationManager` на `LiveClock`; для TradeBar/QuoteBar-подписок он ставит `MixedInputBarConsolidator`: тики идут в `Tick(Quote)Consolidator`, готовые бары — в `TradeBar/QuoteBarConsolidator`, так что провайдер может отдавать либо тики, либо бары своего (или более мелкого) разрешения. Бар с `EndTime = T` выходит из `ScannableEnumerator.Scan` в тот же шаг, если часы ≥ T, — поэтому replay сначала ставит время, потом пушит бар, потом делает шаг.

Отличие от PLAN.md: данные отвязаны от брокера. План предполагал `BrokerageJsWrapper` с `AggregationManager`+`pushTicks`; здесь источник данных — отдельный модуль (`--data-provider-live`), как `--data-provider-live` в lean-cli. В фазе 8 JS-брокер сможет быть и провайдером данных (тот же `LeanDataProvider`-контракт), а для paper-торговли по чужому фиду это разделение нужно в любом случае.

### Команды

`quantlean live stop|liquidate|submit-order|cancel-order|update-order|add-security|command` пишут `command-<uuid>.json` в папку запущенного деплоя (`PROJECT/live/<ts>/`, запущенность — живой `pid`) в формате файлов команд LEAN (`{"$type": "QuantConnect.Commands.LiquidateCommand, QuantConnect.Common", "Id": ...}`) и ждут `result-<uuid>.json` (до 60 с). Драйвер (`lib/live/driver.mjs`) опрашивает папку, удаляет файл и зовёт `[JSExport] LiveCommand(json)` → очередь `NodeCommandHandler : BaseCommandHandler` (вместо `FileCommandHandler`, читающего cwd) → `NodeLeanManager.SetCommandHandler()`/`Update()` → `CommandResultPacket` → `Host.OnPacket("CommandResult", {id, command, success, result})` → драйвер пишет `result-<id>.json`. После каждого `LiveStep()` драйвер зовёт `bridge.collect()`: шаг — отдельная job event loop, и handle'ы прокси, которые стратегия отпустила, освобождаются ([ADR-25](02-architecture-decisions.md)). `onCommand` стратегии получает payload без `$type` через `CallbackCommand` — как в LEAN; LEAN передаёт его как динамический `Command` (DynamicObject), который `Marshal.Encode` сериализует в JSON и отдаёт JS обычным объектом (`{action: 'status', Id: '...'}`), — прокси по handle не видел бы динамических членов. Примеры адаптеров данных по HTTP (Yahoo Finance, Binance Vision) и paper-деплоя со всеми live-командами — `examples/paper-*`.

## JS-сторона

- `lib/live/driver.mjs` — `LiveDriver` в воркере движка (`job: 'live'` в `lib/engine/job.mjs`): `LiveStart` → `provider.start()` → `setInterval(step, live-step-interval)` (250 мс) + шаг сразу после пуша данных (`live-step-on-data`) + опрос команд; `{type:'stop'}` от родителя (SIGINT/SIGTERM в `live deploy`) → `LiveStop`. По завершении читает `<id>.json` (status file `LiveTradingResultHandler`) — статистика, holdings, cash — и отдаёт их `runEngineJob`.
- `lib/live/data-provider.mjs` — `LeanDataProvider` (`clock: 'real'|'manual'`, `initialize(engine)`, `subscribe/unsubscribe(config)`, `start()`, `stop()`, `pushTradeBars/pushQuoteBars/pushTicks`), упаковка в `Float64Array`, `pickDataProvider`. `lib/live/zip.mjs` — чтение zip LEAN без зависимостей (`readZipEntries`, `readLeanCsv`) и `zonedTimeToUtc`/`tzOffsetMs` через `Intl`. Всё это экспортируется как `quantlean/live` (`package.json` → `lib/live/index.mjs`; внутри стратегии ClientLoader подставляет его по алиасу) и описано в `types/live.d.ts`.
- Провайдер — модуль проекта или workspace: `--data-provider-live replay` → `modules/replay.data.ts` (или `modules/replay.ts`), либо путь. Пример и одновременно тестовый провайдер — `tests/live/fixtures/replay-project/modules/replay.data.ts`: ручные часы, минутные trade+quote бары из `data/equity/usa/minute/<ticker>/<date>_{trade,quote}.zip` только регулярной сессии (если подписка без extended hours), шаг на каждом баре, часовые пульсы вне сессии, `engine.stop()` после последнего бара (или удержание при `QC_REPLAY_HOLD=1` — для теста `live stop`).

## Конфигурация (`lib/engine/config.mjs` → `LIVE_ENGINE_DEFAULTS`, `lib/cli/engine-config.mjs` → `liveEngineConfig`)

`environment: live-paper`, `live-mode: true`, `live-mode-brokerage: PaperBrokerage`, хендлеры `QuantConnect.Node.Live.{NodeLiveSetupHandler, NodeLiveResultHandler, NodeLiveDataFeed, NodeLiveRealTimeHandler, NodeLiveTransactionHandler}`, `data-aggregator: NodeAggregationManager`, `live-step-interval`, `live-step-on-data`; `--live-cash-balance USD:100000` / `--live-holdings SPY:10:300` → `live-cash-balance`/`live-holdings` (JSON, как читает `PaperBrokerage`). Из `lean.json` берутся верхний уровень и блок `environments["live-paper"]`, кроме ключей, принадлежащих движку.

## Паритет с бэктестом: что совпадает и что отличается по построению

Replay 2013-10-07…11 на `ReplayParity` (SPY minute, `setHoldings 0.5` на первом баре, market-ордер −50 по расписанию в 10:00, limit-ордер в 15:30): **11 сделок совпали полностью** (id, UTC-время, количество, цена, комиссия), 5 scheduled-событий — одно и то же время и цена, `cash/fees/qty/equity` в `onEndOfAlgorithm` равны. Что для этого нужно знать:

- **Цены не корректируются.** `LiveTradingDataFeed.PricesShouldBeScaled(liveMode: true)` — false, live-акции всегда raw. Стратегия для паритета должна быть на `DataNormalizationMode.Raw` (в фикстуре — явный параметр `addEquity`); иначе бэктест (Adjusted) разойдётся.
- **Внесессионные данные.** В live `SubscriptionFilterEnumerator` не отдаёт бары вне торговых часов в `OnData`, но обновляет ими цену бумаги (`SetMarketPrice`), поэтому equity на 20:00 отличается от бэктеста (−/+ последний пост-маркет бар). Провайдер, уважающий `extendedMarketHours` подписки, этого не делает — так поступает replay.
- **Статистика.** `LiveTradingResultHandler` семплирует equity по настенным часам (каждые 2 с / день), а не по данным, поэтому Sharpe/Drawdown live-статистики с бэктестом не сравниваются — сравниваются сделки и портфель. `Total Orders` совпадает.
- **Время старта.** `BrokerageSetupHandler.Setup` ставит `SetDateTime(now)` (у нас — `LiveClock`); `setStartDate/setEndDate` в live игнорируются; `onEndOfAlgorithm` вызывается в момент `stop`, а не в полночь после `EndDate`.
- `Portfolio.MarginCallModel = Null` в live (как в LEAN) — маржин-коллы не моделируются.
- `live-mode` `SynchronousProcessing`: `BacktestingTransactionHandler` в live с `PaperBrokerage` (`ConcurrencyEnabled`) ушёл бы в пул потоков — `NodeLiveTransactionHandler` форсирует синхронную обработку; порядок событий ордеров тот же, что в бэктесте.

## CLI

```
quantlean live deploy PROJECT --brokerage "Paper Trading" --data-provider-live replay [-d] [--environment live-paper] [--output DIR]
                            [--live-cash-balance USD:100000] [--live-holdings SPY:10:300] [--parameter NAME VALUE]
quantlean live stop PROJECT
quantlean live liquidate PROJECT [--ticker SPY --security-type Equity --market usa]
quantlean live submit-order PROJECT --ticker SPY --quantity 5 [--order-type Market|Limit|StopMarket|StopLimit|MarketOnOpen|MarketOnClose --limit-price --stop-price --tag]
quantlean live cancel-order PROJECT --order-id N
quantlean live update-order PROJECT --order-id N [--quantity --limit-price --stop-price --tag]
quantlean live add-security PROJECT --ticker AAPL [--security-type Equity --resolution Minute --market usa --extended-market-hours]
quantlean live command PROJECT --data '{"$type": "...", ...}'
quantlean logs --live [--project PROJECT] [-f]
```

Папка запуска `PROJECT/live/<timestamp>/`: `config`, `log.txt`, `pid` (удаляется по завершении), `detached.log` (при `-d`), файлы `LiveTradingResultHandler` (`<id>.json`, `<id>-log.txt`, `<id>-<date>_minute.json`, …), `command-*.json` → `result-*.json`. Названия рынков в командах — строчные, как в LEAN (`usa`); `--market USA` приводится к нижнему регистру.

## Брокер на JavaScript

С фазы 8 исполнение может идти не через `PaperBrokerage`, а через брокера на TS/JS (`--brokerage <имя|модуль>`): `JsBrokerage : Brokerage` в C#, транспорт-воркер с экземпляром брокера, SyncBridge для блокирующих вызовов LEAN, асинхронные ордера с событиями. Шаг цикла тот же; `transaction-handler` меняется на `NodeBrokerageTransactionHandler`. Подробно — [10-brokerage.md](10-brokerage.md).

## Строка шага под `--verbose` (бэктест, paper, live)

Многопоточность LEAN заменена шаговым циклом на одном потоке, поэтому зависание выглядит как тишина. `--verbose` у `backtest` и `live deploy` включает в конфиге `step-log: true` (интервал — `step-log-interval`, по умолчанию 1000 мс), и каждый контур раз в секунду пишет строку о своём шаге:

- **Бэктест** — из C#: `NodeBacktestingResultHandler : BacktestingResultHandler` (`lean/Lean.Node/Providers`, теперь `result-handler` по умолчанию; без `step-log` поведение идентично базовому) в `ProcessSynchronousEvents` — вызове из цикла `AlgorithmManager` на каждой порции данных — печатает `Backtest step: algorithm time 2013-10-11 10:26:00, 89% of 2013-10-07..2013-10-11, equity 101162.49, orders 1, securities 1, loop iterations 1617, elapsed 1.0 s`; первая строка — на первом шаге, последняя — `Backtest step (final)` из `Exit()` (ровно одна: `Exit` форсирует обработку дважды). Прогресс — доля `[StartDate, EndDate]` по времени алгоритма. Поток wasm занят циклом, JS в это время не выполняется — поэтому строка идёт из C# через `Log.Trace` → `NodeLogHandler` → хост. Вторая строка бэктеста — из JS (`sweepLogger` в `lib/engine/job.mjs`, [ADR-25](02-architecture-decisions.md)): раз в `step-log-interval` и в финале `bridge sweep: 12 engine step(s), 5 gc run(s) released 23 410 handle(s) in 61 ms; proxies created 25 006, live 1 596; slices 24 000, elapsed 9.4 s` — сколько шагов движка прошло, сколько раз сработал `gc()`, сколько handle'ов освобождено и сколько прокси живо; если `--expose-gc` включить не удалось, строка говорит об этом.
- **Paper и live** — из JS: `LiveDriver.logStep` после каждого `LiveStep()` копит причины шагов (`command`, `data`, `provider`, `timer`; в строке — в алфавитном порядке, а не в порядке появления, чтобы строка не зависела от тайминга) и раз в интервал пишет `live step #412: data 9, timer 4; engine time 2026-12-24 10:12:03, status Running, data points 5851 (+118), pushed 118 in 9 call(s), subscriptions 2, pending commands 0, bridge 3 gc run(s) released 15 220 handle(s) in 40 ms (live proxies 812), elapsed 12.0 s`; финальный шаг (`finished`) печатается сразу с пометкой `(final)`. Поле `bridge …` — результат `bridge.collect()` после каждого `LiveStep()` ([ADR-25](02-architecture-decisions.md)). Данные берутся из `State()` рантайма (`steps`, `utcTime`, `dataPoints`, `subscriptions`, `pendingCommands`) и счётчиков пушей драйвера. `-d` пишет те же строки в `detached.log`/`log.txt`.

Без `--verbose` строк шага нет; уровень `Trace` печатается всегда, поэтому отбор идёт конфигом, а не фильтром вывода.

## Что не вошло / дальше

- Реальные часы покрыты тестом фазы 8 (симулятор биржи на настенных часах, `tests/live/brokerage.test.mjs`).
- `LookupSymbols`/`CanPerformSelection` (`IDataQueueUniverseProvider`) — через `lookupSymbols` JS-брокера (`static providesSymbolLookup`), иначе пусто.
- Опционы/фьючерсы в live берут цепочки из папки данных (`BacktestingOptionChainProvider` регистрируется в Composer: `LiveOptionChainProvider` ломается на `ServicePointManager` в wasm).
- `add-security` в replay с удержанными часами вступает в силу только при следующем движении часов (юниверс пользователя пересчитывается по времени) — см. комментарий в тесте.
