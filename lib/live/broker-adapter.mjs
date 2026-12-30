/**
 * Engine side of a JavaScript brokerage (PLAN §7.1 "BrokerAdapter"): turns the C# JsBrokerage host calls into messages for
 * the transport thread and feeds its events, data and engine requests back into the wasm runtime through the LiveDriver.
 */
import { SyncClient } from './sync-bridge.mjs';

// updateOrder and cancelOrder are synchronous too (round 98): LEAN's transaction handler needs their answer to fail the
// request when the brokerage refuses, otherwise LEAN's order and the exchange's drift apart; getOrder serves the reconciliation
const SYNC_METHODS = new Set(['info', 'connect', 'getCashBalance', 'getAccountHoldings', 'getOpenOrders', 'getOrder', 'getOrders', 'getHistory', 'lookupSymbols', 'updateOrder', 'cancelOrder']);
const ORDER_METHODS = new Set(['updateOrder', 'cancelOrder', 'getOrder']);
const PUSH_METHOD = { tradeBars: 'PushTradeBars', quoteBars: 'PushQuoteBars', ticks: 'PushTicks' };

export class BrokerAdapter {
  /**
   * @param {object} o
   * @param {{eventPort: MessagePort, syncPort: MessagePort, sab: SharedArrayBuffer}} o.endpoint
   * @param {number} [o.syncTimeoutMs]
   * @param {number} [o.historyTimeoutMs]
   * @param {number} [o.orderTimeoutMs] updateOrder / cancelOrder / getOrder
   */
  constructor({ endpoint, syncTimeoutMs = 60_000, historyTimeoutMs = 10 * 60_000, orderTimeoutMs = 10_000 }) {
    this.endpoint = endpoint;
    this.sync = new SyncClient(endpoint);
    this.syncTimeoutMs = syncTimeoutMs;
    this.historyTimeoutMs = historyTimeoutMs;
    // updateOrder, cancelOrder and getOrder are asked while the loop runs and block it: a short timeout of their own (a
    // timed out update or cancel is a failed request to LEAN's transaction handler, which catches the exception)
    this.orderTimeoutMs = orderTimeoutMs;
    this.driver = null;
    this.info = null;
    this.ready = new Promise((resolve, reject) => { this._resolveReady = resolve; this._rejectReady = reject; });
    this.ready.catch(() => {});
    /** resolves when the transport confirms `stop` (or dies): the engine job waits for it before it ends */
    this.stoppedConfirmed = new Promise((resolve) => { this._resolveStopped = resolve; });
    this.stopped = false;
    /**
     * the brokerage's events, waiting for the next step (round 104): applying an order event runs the strategy's
     * onOrderEvent and its execution and risk models (BrokerageTransactionHandler.HandleOrderEvents calls them inline), and
     * that must happen inside a step, not in a message callback between steps, so that the step's bridge sweep, its runtime
     * error watch and its step line see it, and the single threaded contract holds: nothing of the strategy runs between steps
     */
    this.pendingEvents = [];
    endpoint.eventPort.on('message', (m) => this.onMessage(m));
    /** the LiveDriver data provider facade: subscriptions go to the brokerage */
    // one entry per subscription of the engine, counted (round 105): two streams of a symbol that differ only in being
    // internal (the underlying of an option next to the user's own subscription) are two subscriptions, and removing one
    // keeps the other
    const subscriptionKey = (c) => `${c.id}|${c.tickType}|${c.resolution}|${c.dataType ?? ''}|${c.isInternalFeed ? 'internal' : 'user'}`;
    this.dataProvider = {
      clock: 'real',
      subscriptions: new Map(),
      engine: null,
      initialize: () => {},
      subscribe: (config) => {
        const key = subscriptionKey(config);
        const entry = this.dataProvider.subscriptions.get(key);
        if (entry) entry.count++; else this.dataProvider.subscriptions.set(key, { config, count: 1 });
        this.post('subscribe', config);
      },
      unsubscribe: (config) => {
        const key = subscriptionKey(config);
        const entry = this.dataProvider.subscriptions.get(key);
        if (entry && --entry.count <= 0) this.dataProvider.subscriptions.delete(key);
        this.post('unsubscribe', config);
      },
      start: () => this.post('start'),
      stop: () => this.stop(),
    };
  }

  attach(driver) { this.driver = driver; }

  /**
   * the transport thread died: a pending readiness wait fails at once (the deployment ends with the message instead of
   * waiting for a `ready` that cannot come), and LEAN gets a brokerage Error message (the message handler ends the algorithm
   * with a runtime error)
   */
  lost(message) {
    this._rejectReady(new Error(`the brokerage transport is gone: ${message}`));
    this._resolveStopped();
    if (this.stopped) return;
    this.stopped = true;
    const driver = this.driver;
    if (!driver || driver.finished) return;
    this.pendingEvents.push({ kind: 'message', payload: { type: 'Error', code: 'transport', text: `the brokerage thread is gone, no order or data can reach the engine any more: ${message}` } });
    driver.scheduleStep('brokerage-lost');
  }

  /**
   * Applies the queued events to the engine (JsBrokerage.DispatchEvent). The driver calls it at the start of every step and
   * before a stop, so the strategy's reaction to a fill runs inside the step. Returns the number of events applied.
   */
  flushEvents() {
    const driver = this.driver;
    if (!driver || this.pendingEvents.length === 0) return 0;
    const events = this.pendingEvents;
    this.pendingEvents = [];
    for (const m of events) {
      try { driver.exports.BrokerEvent(m.kind, JSON.stringify(m.payload ?? {})); }
      catch (e) { driver.log('Error', `brokerage event ${m.kind} failed: ${e?.managed_stack ?? e?.stack ?? e}`); }
    }
    return events.length;
  }

  /** host imports for bootRuntime */
  hostImports() {
    return { brokerInvoke: (method, json) => this.invoke(method, json) };
  }

  invoke(method, json) {
    // a dead or stopped transport cannot answer: fail the call now instead of parking the engine thread for the full timeout
    if (this.stopped) throw new Error(`the brokerage transport is gone: '${method}' cannot be answered`);
    const args = json ? JSON.parse(json) : null;
    if (SYNC_METHODS.has(method)) {
      const value = this.sync.call(method, args, this.timeoutFor(method));
      if (method === 'connect' || method === 'info') this.info = { ...(this.info ?? {}), ...(value ?? {}) };
      // the engine connected to the brokerage: the host's kill switch policy counts from here (round 105)
      if (method === 'connect') this.onConnected?.();
      return JSON.stringify(value ?? null);
    }
    this.post(method, args);
    return 'true';
  }

  timeoutFor(method) {
    if (method === 'getHistory') return this.historyTimeoutMs;
    if (ORDER_METHODS.has(method)) return this.orderTimeoutMs;
    return this.syncTimeoutMs;
  }

  post(method, args) {
    if (this.stopped && method !== 'stop' && method !== 'disconnect') return;
    try { this.endpoint.eventPort.postMessage({ t: 'call', method, args }); } catch (e) { this.driver?.log('Error', `brokerage: cannot send ${method}: ${e?.message ?? e}`); }
  }

  onMessage(m) {
    const driver = this.driver;
    switch (m?.t) {
      case 'ready': this.info = m.info; this._resolveReady(m.info); break;
      case 'fatal': this._rejectReady(Object.assign(new Error(m.message), { stack: m.stack })); driver?.log('Error', `brokerage transport failed: ${m.stack || m.message}`); break;
      case 'stopped': this._resolveStopped(); break;
      case 'log': driver?.log(m.level, m.message); break;
      case 'event':
        if (!driver || driver.finished) return;
        this.pendingEvents.push({ kind: m.kind, payload: m.payload });
        driver.scheduleStep('brokerage-event');
        break;
      case 'data':
        if (!driver || driver.finished) return;
        driver.push(PUSH_METHOD[m.kind], m.symbolId, m.values, m.exchangeTime);
        break;
      case 'engine':
        if (!driver || driver.finished) return;
        try { driver[m.method](...(m.args ?? [])); } catch (e) { driver.log('Error', `brokerage engine.${m.method} failed: ${e?.message ?? e}`); }
        break;
      default: break;
    }
  }

  /**
   * asks the transport to stop the brokerage (its `stop()`: cancel what it must, close the connection) and resolves when
   * the transport confirms, or after `timeoutMs` if it does not
   */
  stop({ timeoutMs = 5_000 } = {}) {
    if (!this.stopped) {
      this.stopped = true;
      this.post('stop');
    }
    return Promise.race([this.stoppedConfirmed, new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.())]);
  }
}
