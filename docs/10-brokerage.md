# Brokerage in JavaScript (Phase 8): `LeanBrokerage`, transport, SyncBridge

Phase goal (PLAN.md §7.1–7.3, §9 Phase 8): order execution through a brokerage written in TypeScript/JavaScript, with the same C# engine. Acceptance criterion: ticks reach `onData` with a delay ≤ `live-step-interval`; `marketOrder` → `Submitted` → `Filled` through `emitOrderEvent`; a disconnect → `onBrokerageDisconnect`, recovery → `onBrokerageReconnect` and order reconciliation; a reconnection timeout stops the algorithm with a runtime error; the `live stop/submit-order/cancel-order/...` commands work with the JS brokerage. Verified by `tests/live/brokerage.test.mjs` (the reference brokerage is the exchange simulator `tests/live/fixtures/sim-project/modules/sim.brokerage.ts`).

## Thread model

```
CLI main thread (quantlean live deploy)            engine worker (worker_threads)             transport worker
┌──────────────────────────────┐   workerData    ┌──────────────────────────────┐  eventPort  ┌─────────────────────────────┐
│ runEngineJob                 │ ──────────────▶ │ dotnet.js + Lean.Node.wasm   │ ◀─────────▶ │ modules/<x>.brokerage.ts    │
│ createBrokerTransport()      │                 │ LiveDriver + BrokerAdapter   │  syncPort   │ (LeanBrokerage), RemoteEngine│
│ kill switch on crash         │ ◀─ 'done'/exit  │ C#: JsBrokerage ──▶ brokerInvoke│ ◀── SAB ──▶ │ serveSyncRequests           │
└──────────────────────────────┘                 └──────────────────────────────┘             └─────────────────────────────┘
```

- **Transport worker** (`lib/live/transport-worker.mjs`) — a separate thread with the instance of the user's brokerage: network, reconnections, state mirror. It is created by the parent of the engine worker (`runEngineJob`, `lib/engine/backtest.mjs`), so it survives an engine crash: if the engine worker exited without `done`, the parent sends `killSwitch` to the transport (the brokerage cancels open orders or liquidates positions — `static killSwitch`) and only then shuts it down. With `--debug inspector` the engine is a child process without shared memory with the parent, and the transport is created by the engine process itself (the kill switch on a wasm crash is not available there).
- **Engine worker**: `BrokerAdapter` (`lib/live/broker-adapter.mjs`) — the JS half of the wrapper: `[JSImport] brokerInvoke(method, json)` from C# → either a synchronous call through SyncBridge or `postMessage` to the transport; transport events/data → `[JSExport] BrokerEvent(kind, json)` / `PushTicks|PushTradeBars|PushQuoteBars` → a driver step.
- **Difference from the plan**: the transport is not the main thread but a separate worker created by the main thread. The CLI main thread stays thin (logs, signals), and the transport is built the same way for the worker- and process-based engine host.

### SyncBridge (`lib/live/sync-bridge.mjs`)

**Orders open before the deployment.** `getOpenOrders()` may return orders LEAN never placed (`id` 0); LEAN assigns them ids of its own at start and the strategy sees them in `transactions.getOpenOrders()`. A later `cancelOrder`/`updateOrder` for such an order carries that LEAN id, which the brokerage has never seen, so a brokerage must look its orders up by `brokerIds`, never only by the LEAN id (the simulated exchange of `tests/live` does both). Holdings come from `getAccountHoldings()`; a position in a symbol the strategy did not subscribe is added by LEAN as an unrequested security at the holding's `marketPrice`.

The `IBrokerage` contract is blocking: `Connect`, `GetCashBalance`, `GetAccountHoldings`, `GetOpenOrders` (start, cash sync, reconciliation), `GetHistory` (warm-up, `history()`), `LookupSymbols`. The wasm thread cannot `await`, so: `SyncClient.call(method, args, timeout)` → `Atomics.store(sig, 0)`, `syncPort.postMessage(req)`, `Atomics.wait(sig, 0, 0, timeout)`, `receiveMessageOnPort(syncPort)` (the synckit pattern). Transport: `serveSyncRequests` → `await handler()` → `postMessage(reply)` → `Atomics.store(sig, 1)` + `Atomics.notify`. The sync channel has a separate `MessagePort` without `on('message')`, otherwise the reply would go to the listener. Timeouts: `live-brokerage-sync-timeout` (60 s), 10 min for history; an overdue reply is skipped by `id`. While the engine sits in `Atomics.wait`, the transport keeps working (its own thread), events accumulate in `eventPort`.

### Asynchronous orders

`JsBrokerage.PlaceOrder/UpdateOrder/CancelOrder` return `true` immediately ("accepted for sending"), the transport `await`s the brokerage's `placeOrder()`: `false`/exception → `emitOrderEvent({status:'Invalid'})`; for update/cancel a rejection → `emitMessage('Warning')`. This is how LEAN's asynchronous brokerages behave (IB, Binance). Consequences for the engine:

- `NodeBrokerageTransactionHandler : BrokerageTransactionHandler` — `SynchronousProcessing => true`, requests are processed immediately in `WaitForOrderSubmission` (as with `BacktestingTransactionHandler`), not in the thread pool; `ProcessSynchronousEvents` drains the queue; the clock is `LiveClock`. Without this `AddOrder` would wait 1 s for `OrderSet` on the wasm thread, and the request would never be processed.
- `MarketOrder(..., asynchronous: false)` in live LEAN waits 5 s for the fill (`SecurityTransactionManager.WaitForOrder`, `MarketOrderFillTimeout`). The fill arrives through the host event loop, which is exactly what a blocking wait on the wasm thread stops — `NodeLiveSetupHandler` sets `MarketOrderFillTimeout = 0`. Semantics: in quantlean live mode all orders are asynchronous, `onOrderEvent` arrives on the next step (for PaperBrokerage the fill is still synchronous within the step — nothing changes there).

### Brokerage events → LEAN (`JsBrokerage.HandleEvent`)

| `emit*` | C# |
| --- | --- |
| `emitOrderEvent({orderId, status, fillPrice, fillQuantity, fee, feeCurrency, message, time, brokerIds})` | `Order` by id from `Transactions`, `new OrderEvent(order, utcTime, OrderFee, message) {Status, FillPrice, FillQuantity}` → `OnOrderEvent` → `BrokerageTransactionHandler.HandleOrderEvents` (portfolio, `onOrderEvent`). `brokerIds` on mismatch → `OnOrderIdChangedEvent`. An order unknown to LEAN — by `symbol`/`direction` from the event. |
| (filter before `OnOrderEvent`: `JsBrokerage.Accept`) | reports a real exchange sends that the transaction handler would apply as they come: a repeated fill of an order already `Filled` is dropped (the holding would double), an acknowledgement (`Submitted`, `UpdateSubmitted`, `New`, `CancelPending`) that arrives after the order closed is dropped (the status would go back to `Submitted`); a fill reported for an order already `Canceled` is applied, since the exchange matched it before the cancel, and logged as an error (the order ends `Filled`). A fill for an order id LEAN never placed is logged by LEAN and ignored. |
| `emitOrderIdChanged`, `emitAccountChanged(currency, cash)` | `BrokerageOrderIdChangedEvent`, `AccountEvent` |
| `emitMessage(type, code, text)` / `emitDisconnected` / `emitReconnected` | `BrokerageMessageEvent` → `NodeBrokerageMessageHandler`: Information → `Debug`, Warning → `Error`, Error → runtime error, Disconnect → deadline (`live-brokerage-reconnect-initial-delay-seconds`, 900 by default; `-open-threshold-seconds` 300) and `onBrokerageDisconnect`, Reconnect → `onBrokerageReconnect`. The deadline is checked on the step (`CheckDeadlines`): not reconnected → `SetRuntimeError` → the algorithm stops. |
| `emitReconnected` with `static reconcileOnReconnect = true` | **reconciliation**: the brokerage's `getOpenOrders()` against `Transactions.GetOpenOrders()`: open in LEAN but absent at the brokerage → `OrderEvent Canceled` "not found at the brokerage after reconnect"; unknown to LEAN → `NewBrokerageOrderNotification` (LEAN's default message handler warns and ignores). |
| `emitOptionAssignment`, `emitDelisting`, `emitNewBrokerageOrder` | `OnOptionPositionAssigned`, `DelistingNotification`, `NewBrokerageOrderNotification` |

The DTOs are flat (`lean/Lean.Node/Live/LiveSnapshots.cs`, types in `types/live.d.ts`): `SymbolSnapshot {value, id, market, securityType}` (`id` is `SecurityIdentifier.ToString()`, the symbol is restored exactly from it; without `id`, a futures ticker in LEAN's contract form such as `ES20Z13` or an option ticker in the OSI form names that contract, a plain root the canonical, round 75), `OrderSnapshot` (id, brokerIds, symbol, type, direction, quantity, limit/stop/trigger price, trailing, status, time ms, tag, timeInForce, group), `OrderEventInput`, `HoldingSnapshot`, `CashAmountInput`, `HistoryRequestSnapshot`. Orders from the brokerage (`getOpenOrders`) are converted to the JSON form of LEAN's `OrderJsonConverter` and read by its own `CreateOrderFromJObject`. History: `getHistory(request)` returns an array of bars/ticks (or `{bars|ticks, exchangeTime}`), the transport packs them into the same `Float64Array` layouts as push data (`DataCodec`).

## The `LeanBrokerage` contract (`lib/live/brokerage.mjs`, `quantlean/live`)

```ts
export default class MyBrokerage extends LeanBrokerage {
  static brokerageName = 'My Exchange';          // --brokerage "My Exchange"
  static options = [{ name: 'api-key', env: 'MYEX_API_KEY', secret: true, help: '...' }]; // → --api-key, env, lean.json "my-exchange-api-key", prompt
  static brokerageModel = 'Default';             // QuantConnect.Brokerages.BrokerageName → algorithm.SetBrokerageModel
  static accountType = 'Margin';
  static providesData = true;                    // subscription data comes from the brokerage (otherwise --data-provider-live is needed)
  static providesHistory = false;                // getHistory → history-provider = [BrokerageHistoryProvider, data folder]
  static reconcileOnReconnect = false;
  static killSwitch = 'cancel-orders';           // 'liquidate' | 'none'
  static testnet = true;                         // the venue has a sandbox: `live deploy --testnet` → this.isTestnet, this.endpoint
  static endpoints = { live: { rest: 'https://api.myex.com' }, testnet: { rest: 'https://testnet.myex.com' } };
  accountBaseCurrency = 'USD';
  async connect(); async disconnect(); isConnected();
  async placeOrder(order: OrderSnapshot): Promise<boolean>; async updateOrder(order); async cancelOrder(order);
  async getCashBalance(); async getAccountHoldings(); async getOpenOrders(); async getHistory(request); async lookupSymbols(request);
  // data (LeanDataProvider): subscribe(config) / unsubscribe / start() / stop(); this.pushTicks(id, [...]) etc.
  // events: emitOrderEvent, emitOrderIdChanged, emitAccountChanged, emitMessage, emitDisconnected, emitReconnected, ...
}
```

The constructor receives `settings` — the values of `static options`. The brokerage module imports only `quantlean/live` (there is no wasm in the transport, and no `QCAlgorithm`/`Lean` globals there). Data is pushed through the transport's `RemoteEngine`: batches within one turn of the event loop are concatenated and passed to the engine worker as a `Float64Array` with transfer; `engine.step()/stop()/setTime()` are messages.

## Testnet mode (`static testnet`, `--testnet`)

The exchange sandbox is a property of the brokerage, not a separate CLI mode: the same class, the same contract, different addresses. The brokerage declares `static testnet = true`, and `describeBrokerage` adds an implicit boolean setting `testnet` to it (if `static options` has no setting of its own with that name): the `--testnet` flag of the `live deploy` command (a permanent flag, `--no-testnet` clears it), the environment variable `<SLUG>_TESTNET` (`SIM_EXCHANGE_TESTNET=true`), the `lean.json` key `"<slug>-testnet": true` (top level or the environment block); the precedence is the same as for the other settings, the flag wins. Boolean settings (`type: 'boolean'` on `BrokerageOption`, now available for custom options too) accept `true|false|1|0|yes|no|on|off`, are not requested interactively and land in `settings` as the string `'true'`/`'false'`. On the instance: `this.isTestnet` and `this.endpoint` — `static endpoints.testnet` or `.live` (any structure: REST/WS URLs, network id); the brokerage substitutes them into `connect()`/requests.

Deployment: the `Running …` line shows `brokerage: X [TESTNET]`, the banner `X runs in TESTNET mode: orders go to the sandbox of the venue, not to live trading` goes to stdout and `log.txt`, the transport writes `… loaded from x.brokerage.ts [TESTNET] (endpoint …)`, the deployment config has `brokerage-testnet: true`. `--testnet` with `Paper Trading` or with a brokerage without `static testnet` is an error before the engine starts: the paper brokerage does not send orders anywhere, and for a brokerage without a sandbox the flag would be silently ignored. The detached process (`-d`) receives `--testnet`/`--no-testnet` explicitly together with the other settings in `QUANTLEAN_BROKERAGE_SETTINGS`.

## The `modules/` folder: lookup by name, not autoloading

The engine loads nothing from `modules/` on its own. The folder serves exactly two flags of `live deploy`, and each of them loads one module, chosen by name:

| Flag | Lookup order | Scans the folder? |
|---|---|---|
| `--brokerage NAME` | `modules/NAME.brokerage.<ext>`, then `modules/NAME.<ext>`, in the project and then in the workspace. If no file has that name, every `modules/*.brokerage.*` of both folders is loaded one by one and its `static brokerageName` is compared with NAME (case-insensitive): `--brokerage "Sim Exchange"` finds `modules/sim.brokerage.ts`. | only for this name match and for the `Available: …` list of the error |
| `--data-provider-live NAME` | `modules/NAME.data.<ext>`, then `modules/NAME.<ext>`, project then workspace. | never |
| either flag with a path (`./x.ts`, `modules/x.ts`, an absolute path) | resolved against the current folder, the project and the workspace | never |

`<ext>` runs through the loader's variants: `.ts .tsx .mts .cts .js .jsx .mjs .cjs`, so `modules/replay.data.ts` and `modules/binance.data.mjs` are equivalent. There is no `.module.*` suffix, no registry or index file, and a strategy never imports a module: the module runs on the other side of the engine (the brokerage in the transport worker, the data provider in the engine worker).

A brokerage module is loaded twice: once in the CLI main process before argument parsing, so that its `static options` become flags of `live deploy` (`extendLiveDeployOptions` in `lib/cli/main.mjs`; only the static fields are read), and once in the transport worker where it does its work. A data provider is loaded by the live driver in the engine worker. A brokerage with `providesData` needs no provider; Paper Trading without `--data-provider-live` fails before the engine starts. Code: `resolveBrokerage` in `lib/cli/brokerage-modules.mjs`, `resolveProviderModule` in `lib/live/driver.mjs`.

## CLI

`quantlean live deploy PROJECT --brokerage <"Paper Trading" | brokerageName | modules/x.brokerage.ts | path> [--data-provider-live ...] [--testnet] [-d]`. The module is looked up as a path, as `modules/<spec>.brokerage.<ext>` / `modules/<spec>.<ext>` in the project and the workspace, then by `brokerageName` among `modules/*.brokerage.*`. `extendLiveDeployOptions(argv)` at the entry point (`lib/cli/main.mjs`) loads the module before argument parsing and adds its `static options` as flags of `live deploy` (visible in `--help`). The value of a setting: flag → `env` → `lean.json` (environment block, then top level; key `<brokerage-slug>-<name>` or `configKey`) → `default` → interactive prompt in a TTY (secrets are not echoed) → error. Settings are passed to the detached process (`-d`) through the environment variable `QUANTLEAN_BROKERAGE_SETTINGS`, not through the command line.

Engine config (`liveEngineConfig`): `live-mode-brokerage: JsBrokerage`, `js-brokerage` (file), `js-brokerage-name`, `js-brokerage-model`, `js-brokerage-account-type`, `transaction-handler: NodeBrokerageTransactionHandler`, with `providesHistory` — `history-provider: [BrokerageHistoryProvider, SubscriptionDataReaderHistoryProvider]`. Composer finds `JsBrokerageFactory` by the type name `JsBrokerage` (the Lean.Node assembly is marked `[ComposerPluginAssembly]`).

The `live stop | liquidate | submit-order | cancel-order | update-order | add-security | command` commands work the same way as with PaperBrokerage ([09-live.md](09-live.md)): `OrderCommand` goes through `BrokerageTransactionHandler` → `JsBrokerage.PlaceOrder` → brokerage events.

## Reference brokerage and tests (`tests/live/brokerage.test.mjs`, `bridge-unit.test.mjs`)

`sim.brokerage.ts` is an exchange simulator: a random walk of BTCUSD (Coinbase) with trade+quote ticks every 100 ms on wall clock, REST latency (`--sim-latency-ms`), fills of market orders at the last price with a 0.1 % fee, limit — on crossing, update/cancel, scenarios `QC_SIM_SCENARIO=disconnect:<after ms>:<for ms|never>`, stop by `QC_SIM_DURATION_MS`. The `SimLive` strategy (`Resolution.Tick`) logs tick latency (`Date.now() - tick.endTime`), order events, `onBrokerageDisconnect/Reconnect`.

Results (4 CPUs, 100 ms step): tick latency — median 2 ms, maximum ~60 ms (the step is launched right after a push, `live-step-on-data`); `marketOrder` → Submitted → Filled 0.5 BTC with a fee; limit → Submitted → UpdateSubmitted → CancelPending → Canceled; a 3.5 s disconnect → `BrokerageDisconnect`, after 1 s `BrokerageReconnect`; `disconnect:…:never` with a 2 s deadline → runtime error and stop; a wrong key (`connect()` throws) → the deployment fails at `Setup`. CLI: `--help` shows the brokerage flags, `deploy -d` → `submit-order` (Limit BTCUSD through `OrderCommand`) → `cancel-order` → `stop`. Testnet: the simulator declares `static testnet` and `endpoints` (`api.sim.exchange` / `testnet.sim.exchange`), the test checks the flag (banner, `[TESTNET]`, `connected to https://testnet.sim.exchange (testnet)`, `brokerage-testnet: true` in the config), `SIM_EXCHANGE_TESTNET=true`, the `sim-exchange-testnet` key in `lean.json`, `--no-testnet` on top of the variable, errors for `Paper Trading --testnet` and for `SIM_EXCHANGE_TESTNET=maybe`; the same test covers `--verbose` → `live step #N` lines ([09-live.md](09-live.md)). The public websocket stream from the plan is replaced by the simulator: tests must be deterministic and not depend on the network; connecting to a real exchange is the same API (`connect()` opens a socket, `pushTicks` from its messages).

## Limitations

- Since round 97 a transport that dies or hangs before `ready`, a dead transport under a blocking call, and a `stop()` cut short by the host are handled (readiness timeout, dead marker, confirmed stop; `docs/09-live.md`, "Hangs, limits and the watchdog"); the host's watchdog names a blocking call that outlives `algorithm-manager-time-loop-maximum`.
- The transport is created before `LiveStart`, so `connect()` is called from `BrokerageSetupHandler.Setup` synchronously (SyncBridge): a long login blocks the engine, but this is how it is in LEAN too.
- `getHistory` answers only when the brokerage declared `providesHistory`; otherwise LEAN takes history from the data folder.
- `engine.state` is not available in the transport (`null`): the engine state is in another thread.
- The kill switch is covered by a unit test of the base class; a crash of the wasm worker is not reproduced in the integration test. The other direction is: when the **brokerage thread dies** (an uncaught exception in one of its timers, `process.exit`), the transport reports it to the engine (`onLost` → `BrokerAdapter.lost`), which hands LEAN a brokerage `Error` message naming the crash; the message handler ends the algorithm with a runtime error at once instead of stepping on a dead link until the reconnect deadline (`tests/live/chaos.test.mjs`).

## Chaos exchange (`tests/live/chaos.test.mjs`, `tests/live/fixtures/chaos-project`)

`chaos.brokerage.ts` is the simulator with the misbehaviour chosen by the tag of the order (`partial`: three partial fills; `duplicate`: every report twice; `reject-sync`: `placeOrder` returns false; `reject-async`: `Submitted`, then `Invalid`; `throw`: `placeOrder` throws; `out-of-order`: `Filled` before `Submitted`; `late-fill`: the cancel is confirmed, then the exchange reports the fill; `vanish`: the order is gone after a disconnect; `unknown`: a fill for an order id LEAN never placed) and by `QC_CHAOS_SCENARIO` (`disconnect:<at>:<for>` with a foreign open order appearing meanwhile, `flap:<at>:<count>`, `reconcile-throws:<at>:<for>`, `crash:<at>`, `silent:<at>`). `ChaosLive` places the tagged order, then a plain one, and logs every event and the final state. What the tests pin down: partial fills add up on the ticket and the holding; duplicates and late acknowledgements are dropped (see `Accept` above); all three kinds of rejection end `Invalid` with the reason and the next order fills; the late fill is applied and logged; the unknown fill is logged and ignored; after a dropped link the vanished order is cancelled with "Order not found at the brokerage after reconnect" and the foreign order is reported through `Ignoring unrecognized order (BrokerId: ...)`; a `getOpenOrders` failure during reconciliation is logged and the deployment goes on; four flaps in 1.6 s reach the strategy as four disconnects and four reconnects; a crash of the brokerage thread ends the deployment with a runtime error within seconds; an exchange that goes silent without disconnecting keeps the loop stepping until the stop.
