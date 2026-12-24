# Брокер на JavaScript (фаза 8): `LeanBrokerage`, транспорт, SyncBridge

Цель фазы (PLAN.md §7.1–7.3, §9 фаза 8): исполнение ордеров через брокера, написанного на TypeScript/JavaScript, при том же C#-движке. Критерий приёмки: тики доходят до `onData` с задержкой ≤ `live-step-interval`; `marketOrder` → `Submitted` → `Filled` через `emitOrderEvent`; обрыв → `onBrokerageDisconnect`, восстановление → `onBrokerageReconnect` и сверка ордеров; таймаут переподключения останавливает алгоритм с runtime error; команды `live stop/submit-order/cancel-order/...` работают с JS-брокером. Проверяется `tests/live/brokerage.test.mjs` (эталонный брокер — симулятор биржи `tests/live/fixtures/sim-project/modules/sim.brokerage.ts`).

## Модель потоков

```
главный поток CLI (quantlean live deploy)          engine worker (worker_threads)             transport worker
┌──────────────────────────────┐   workerData    ┌──────────────────────────────┐  eventPort  ┌─────────────────────────────┐
│ runEngineJob                 │ ──────────────▶ │ dotnet.js + Lean.Node.wasm   │ ◀─────────▶ │ modules/<x>.brokerage.ts    │
│ createBrokerTransport()      │                 │ LiveDriver + BrokerAdapter   │  syncPort   │ (LeanBrokerage), RemoteEngine│
│ kill switch при падении      │ ◀─ 'done'/exit  │ C#: JsBrokerage ──▶ brokerInvoke│ ◀── SAB ──▶ │ serveSyncRequests           │
└──────────────────────────────┘                 └──────────────────────────────┘             └─────────────────────────────┘
```

- **Transport worker** (`lib/live/transport-worker.mjs`) — отдельный поток с экземпляром брокера пользователя: сеть, переподключения, зеркало состояния. Создаётся родителем engine-воркера (`runEngineJob`, `lib/engine/backtest.mjs`), поэтому переживает падение движка: если воркер движка завершился без `done`, родитель шлёт транспорту `killSwitch` (брокер отменяет открытые ордера или ликвидирует позиции — `static killSwitch`) и только потом гасит его. При `--debug inspector` движок — дочерний процесс без общей памяти с родителем, и транспорт создаёт сам процесс движка (kill switch при падении wasm там недоступен).
- **Engine worker**: `BrokerAdapter` (`lib/live/broker-adapter.mjs`) — JS-половина обёртки: `[JSImport] brokerInvoke(method, json)` из C# → либо синхронный вызов через SyncBridge, либо `postMessage` в транспорт; события/данные транспорта → `[JSExport] BrokerEvent(kind, json)` / `PushTicks|PushTradeBars|PushQuoteBars` → шаг драйвера.
- **Отличие от плана**: транспорт — не главный поток, а отдельный воркер, созданный главным потоком. Главный поток CLI остаётся тонким (логи, сигналы), а транспорт одинаково устроен для worker- и process-хоста движка.

### SyncBridge (`lib/live/sync-bridge.mjs`)

Контракт `IBrokerage` блокирующий: `Connect`, `GetCashBalance`, `GetAccountHoldings`, `GetOpenOrders` (старт, cash sync, сверка), `GetHistory` (warm-up, `history()`), `LookupSymbols`. Поток wasm не может `await`, поэтому: `SyncClient.call(method, args, timeout)` → `Atomics.store(sig, 0)`, `syncPort.postMessage(req)`, `Atomics.wait(sig, 0, 0, timeout)`, `receiveMessageOnPort(syncPort)` (паттерн synckit). Транспорт: `serveSyncRequests` → `await handler()` → `postMessage(reply)` → `Atomics.store(sig, 1)` + `Atomics.notify`. Для sync-канала отдельный `MessagePort` без `on('message')`, иначе ответ ушёл бы слушателю. Таймауты: `live-brokerage-sync-timeout` (60 с), для истории 10 мин; просроченный ответ пропускается по `id`. Пока движок стоит в `Atomics.wait`, транспорт работает (свой поток), события копятся в `eventPort`.

### Асинхронные ордера

`JsBrokerage.PlaceOrder/UpdateOrder/CancelOrder` возвращают `true` сразу («принят к отправке»), транспорт `await`-ит `placeOrder()` брокера: `false`/исключение → `emitOrderEvent({status:'Invalid'})`; для update/cancel отказ → `emitMessage('Warning')`. Так ведут себя асинхронные брокеры LEAN (IB, Binance). Следствия для движка:

- `NodeBrokerageTransactionHandler : BrokerageTransactionHandler` — `SynchronousProcessing => true`, запросы обрабатываются сразу в `WaitForOrderSubmission` (как у `BacktestingTransactionHandler`), а не в пуле потоков; `ProcessSynchronousEvents` добирает очередь; часы — `LiveClock`. Без этого `AddOrder` ждал бы 1 с `OrderSet` на потоке wasm, а запрос обрабатывался бы никогда.
- `MarketOrder(..., asynchronous: false)` в live LEAN ждёт заполнения 5 с (`SecurityTransactionManager.WaitForOrder`, `MarketOrderFillTimeout`). Заполнение приходит через event loop хоста, который блокирующее ожидание на потоке wasm как раз и останавливает — `NodeLiveSetupHandler` ставит `MarketOrderFillTimeout = 0`. Семантика: в live-режиме quantlean все ордера асинхронны, `onOrderEvent` приходит на следующем шаге (для PaperBrokerage заполнение по-прежнему синхронно внутри шага — там это ничего не меняет).

### События брокера → LEAN (`JsBrokerage.HandleEvent`)

| `emit*` | C# |
| --- | --- |
| `emitOrderEvent({orderId, status, fillPrice, fillQuantity, fee, feeCurrency, message, time, brokerIds})` | `Order` по id из `Transactions`, `new OrderEvent(order, utcTime, OrderFee, message) {Status, FillPrice, FillQuantity}` → `OnOrderEvent` → `BrokerageTransactionHandler.HandleOrderEvents` (портфель, `onOrderEvent`). `brokerIds` при расхождении → `OnOrderIdChangedEvent`. Неизвестный LEAN ордер — по `symbol`/`direction` из события. |
| `emitOrderIdChanged`, `emitAccountChanged(currency, cash)` | `BrokerageOrderIdChangedEvent`, `AccountEvent` |
| `emitMessage(type, code, text)` / `emitDisconnected` / `emitReconnected` | `BrokerageMessageEvent` → `NodeBrokerageMessageHandler`: Information → `Debug`, Warning → `Error`, Error → runtime error, Disconnect → дедлайн (`live-brokerage-reconnect-initial-delay-seconds`, по умолчанию 900; `-open-threshold-seconds` 300) и `onBrokerageDisconnect`, Reconnect → `onBrokerageReconnect`. Дедлайн проверяется на шаге (`CheckDeadlines`): не переподключился → `SetRuntimeError` → алгоритм останавливается. |
| `emitReconnected` при `static reconcileOnReconnect = true` | **сверка**: `getOpenOrders()` брокера против `Transactions.GetOpenOrders()`: открытые в LEAN, но отсутствующие у брокера → `OrderEvent Canceled` «not found at the brokerage after reconnect»; неизвестные LEAN → `NewBrokerageOrderNotification` (обработчик сообщений LEAN по умолчанию предупреждает и игнорирует). |
| `emitOptionAssignment`, `emitDelisting`, `emitNewBrokerageOrder` | `OnOptionPositionAssigned`, `DelistingNotification`, `NewBrokerageOrderNotification` |

DTO плоские (`lean/Lean.Node/Live/LiveSnapshots.cs`, типы — `types/live.d.ts`): `SymbolSnapshot {value, id, market, securityType}` (`id` — `SecurityIdentifier.ToString()`, по нему символ восстанавливается точно), `OrderSnapshot` (id, brokerIds, symbol, type, direction, quantity, limit/stop/trigger price, trailing, status, time ms, tag, timeInForce, group), `OrderEventInput`, `HoldingSnapshot`, `CashAmountInput`, `HistoryRequestSnapshot`. Ордера от брокера (`getOpenOrders`) переводятся в JSON-форму `OrderJsonConverter` LEAN и читаются его же `CreateOrderFromJObject`. История: `getHistory(request)` возвращает массив баров/тиков (или `{bars|ticks, exchangeTime}`), транспорт упаковывает их в те же `Float64Array`-раскладки, что и push-данные (`DataCodec`).

## Контракт `LeanBrokerage` (`lib/live/brokerage.mjs`, `quantlean/live`)

```ts
export default class MyBrokerage extends LeanBrokerage {
  static brokerageName = 'My Exchange';          // --brokerage "My Exchange"
  static options = [{ name: 'api-key', env: 'MYEX_API_KEY', secret: true, help: '...' }]; // → --api-key, env, lean.json "my-exchange-api-key", prompt
  static brokerageModel = 'Default';             // QuantConnect.Brokerages.BrokerageName → algorithm.SetBrokerageModel
  static accountType = 'Margin';
  static providesData = true;                    // данные подписок идут от брокера (иначе нужен --data-provider-live)
  static providesHistory = false;                // getHistory → history-provider = [BrokerageHistoryProvider, data folder]
  static reconcileOnReconnect = false;
  static killSwitch = 'cancel-orders';           // 'liquidate' | 'none'
  static testnet = true;                         // у площадки есть песочница: `live deploy --testnet` → this.isTestnet, this.endpoint
  static endpoints = { live: { rest: 'https://api.myex.com' }, testnet: { rest: 'https://testnet.myex.com' } };
  accountBaseCurrency = 'USD';
  async connect(); async disconnect(); isConnected();
  async placeOrder(order: OrderSnapshot): Promise<boolean>; async updateOrder(order); async cancelOrder(order);
  async getCashBalance(); async getAccountHoldings(); async getOpenOrders(); async getHistory(request); async lookupSymbols(request);
  // данные (LeanDataProvider): subscribe(config) / unsubscribe / start() / stop(); this.pushTicks(id, [...]) и т. д.
  // события: emitOrderEvent, emitOrderIdChanged, emitAccountChanged, emitMessage, emitDisconnected, emitReconnected, ...
}
```

Конструктор получает `settings` — значения `static options`. Модуль брокера импортирует только `quantlean/live` (в транспорте нет wasm, глобалов `QCAlgorithm`/`Lean` там нет). Данные пушатся через `RemoteEngine` транспорта: пачки за один оборот event loop склеиваются и передаются в engine-воркер `Float64Array` с transfer; `engine.step()/stop()/setTime()` — сообщения.

## Testnet-режим (`static testnet`, `--testnet`)

Песочница биржи — свойство брокера, а не отдельный режим CLI: тот же класс, тот же контракт, другие адреса. Брокер объявляет `static testnet = true`, и `describeBrokerage` добавляет ему неявную булеву настройку `testnet` (если в `static options` нет своей с таким именем): флаг `--testnet` команды `live deploy` (постоянный флаг, `--no-testnet` снимает), переменная окружения `<SLUG>_TESTNET` (`SIM_EXCHANGE_TESTNET=true`), ключ `lean.json` `"<slug>-testnet": true` (верхний уровень или блок окружения); порядок — как у остальных настроек, флаг старше. Булевы настройки (`type: 'boolean'` у `BrokerageOption`, теперь доступен и для собственных опций) принимают `true|false|1|0|yes|no|on|off`, не запрашиваются интерактивно и попадают в `settings` строкой `'true'`/`'false'`. У экземпляра: `this.isTestnet` и `this.endpoint` — `static endpoints.testnet` либо `.live` (любая структура: URL REST/WS, id сети); брокер подставляет их в `connect()`/запросы.

Деплой: в строке `Running …` — `brokerage: X [TESTNET]`, баннер `X runs in TESTNET mode: orders go to the sandbox of the venue, not to live trading` в stdout и `log.txt`, транспорт пишет `… loaded from x.brokerage.ts [TESTNET] (endpoint …)`, в конфиге деплоя `brokerage-testnet: true`. `--testnet` с `Paper Trading` или с брокером без `static testnet` — ошибка до старта движка: paper-брокер никуда не отправляет ордера, а у брокера без песочницы флаг был бы молча проигнорирован. Отсоединённый процесс (`-d`) получает `--testnet`/`--no-testnet` явно вместе с остальными настройками в `QUANTLEAN_BROKERAGE_SETTINGS`.

## CLI

`quantlean live deploy PROJECT --brokerage <"Paper Trading" | brokerageName | modules/x.brokerage.ts | путь> [--data-provider-live ...] [--testnet] [-d]`. Модуль ищется как путь, `modules/<spec>.brokerage.<ext>` / `modules/<spec>.<ext>` в проекте и workspace, затем по `brokerageName` среди `modules/*.brokerage.*`. `extendLiveDeployOptions(argv)` в точке входа (`lib/cli/main.mjs`) до разбора аргументов загружает модуль и добавляет его `static options` флагами в `live deploy` (видны в `--help`). Значение настройки: флаг → `env` → `lean.json` (блок окружения, затем верхний уровень; ключ `<brokerage-slug>-<name>` или `configKey`) → `default` → интерактивный запрос в TTY (секреты не эхо) → ошибка. В отсоединённый процесс (`-d`) настройки передаются через переменную окружения `QUANTLEAN_BROKERAGE_SETTINGS`, а не через командную строку.

Конфиг движка (`liveEngineConfig`): `live-mode-brokerage: JsBrokerage`, `js-brokerage` (файл), `js-brokerage-name`, `js-brokerage-model`, `js-brokerage-account-type`, `transaction-handler: NodeBrokerageTransactionHandler`, при `providesHistory` — `history-provider: [BrokerageHistoryProvider, SubscriptionDataReaderHistoryProvider]`. Composer находит `JsBrokerageFactory` по имени типа `JsBrokerage` (сборка Lean.Node помечена `[ComposerPluginAssembly]`).

Команды `live stop | liquidate | submit-order | cancel-order | update-order | add-security | command` работают так же, как с PaperBrokerage ([09-live.md](09-live.md)): `OrderCommand` проходит `BrokerageTransactionHandler` → `JsBrokerage.PlaceOrder` → события брокера.

## Эталонный брокер и тесты (`tests/live/brokerage.test.mjs`, `bridge-unit.test.mjs`)

`sim.brokerage.ts` — симулятор биржи: случайное блуждание BTCUSD (Coinbase) тиками trade+quote каждые 100 мс на настенных часах, REST-задержка (`--sim-latency-ms`), fill market-ордеров по последней цене с комиссией 0.1 %, limit — при пересечении, update/cancel, сценарии `QC_SIM_SCENARIO=disconnect:<через мс>:<на мс|never>`, остановка по `QC_SIM_DURATION_MS`. Стратегия `SimLive` (`Resolution.Tick`) логирует латентность тиков (`Date.now() - tick.endTime`), события ордеров, `onBrokerageDisconnect/Reconnect`.

Результаты (4 CPU, шаг 100 мс): латентность тиков — медиана 2 мс, максимум ~60 мс (шаг запускается сразу после пуша, `live-step-on-data`); `marketOrder` → Submitted → Filled 0.5 BTC с комиссией; limit → Submitted → UpdateSubmitted → CancelPending → Canceled; обрыв на 3.5 с → `BrokerageDisconnect`, через 1 с `BrokerageReconnect`; `disconnect:…:never` с дедлайном 2 с → runtime error и остановка; неверный ключ (`connect()` бросает) → деплой падает на `Setup`. CLI: `--help` показывает флаги брокера, `deploy -d` → `submit-order` (Limit BTCUSD через `OrderCommand`) → `cancel-order` → `stop`. Testnet: симулятор объявляет `static testnet` и `endpoints` (`api.sim.exchange` / `testnet.sim.exchange`), тест проверяет флаг (баннер, `[TESTNET]`, `connected to https://testnet.sim.exchange (testnet)`, `brokerage-testnet: true` в конфиге), `SIM_EXCHANGE_TESTNET=true`, ключ `sim-exchange-testnet` в `lean.json`, `--no-testnet` поверх переменной, ошибки для `Paper Trading --testnet` и для `SIM_EXCHANGE_TESTNET=maybe`; там же `--verbose` → строки `live step #N` ([09-live.md](09-live.md)). Публичный websocket-стрим из плана заменён симулятором: тесты должны быть детерминированными и не зависеть от сети; подключение к реальной бирже — то же API (`connect()` открывает сокет, `pushTicks` из его сообщений).

## Ограничения

- Транспорт создаётся до `LiveStart`, поэтому `connect()` вызывается из `BrokerageSetupHandler.Setup` синхронно (SyncBridge): долгий логин блокирует движок, но это и в LEAN так.
- `getHistory` отвечает только когда брокер объявил `providesHistory`; иначе LEAN берёт историю из папки данных.
- `engine.state` в транспорте недоступен (`null`): состояние движка в другом потоке.
- Kill switch покрыт unit-тестом базового класса; падение wasm-воркера в интеграционном тесте не воспроизводится.
