/**
 * Engine side of a JavaScript brokerage (PLAN §7.1 "BrokerAdapter"): turns the C# JsBrokerage host calls into messages for
 * the transport thread and feeds its events, data and engine requests back into the wasm runtime through the LiveDriver.
 */
import { SyncClient } from './sync-bridge.mjs';

const SYNC_METHODS = new Set(['info', 'connect', 'getCashBalance', 'getAccountHoldings', 'getOpenOrders', 'getHistory', 'lookupSymbols']);
const PUSH_METHOD = { tradeBars: 'PushTradeBars', quoteBars: 'PushQuoteBars', ticks: 'PushTicks' };

export class BrokerAdapter {
  /**
   * @param {object} o
   * @param {{eventPort: MessagePort, syncPort: MessagePort, sab: SharedArrayBuffer}} o.endpoint
   * @param {number} [o.syncTimeoutMs]
   * @param {number} [o.historyTimeoutMs]
   */
  constructor({ endpoint, syncTimeoutMs = 60_000, historyTimeoutMs = 10 * 60_000 }) {
    this.endpoint = endpoint;
    this.sync = new SyncClient(endpoint);
    this.syncTimeoutMs = syncTimeoutMs;
    this.historyTimeoutMs = historyTimeoutMs;
    this.driver = null;
    this.info = null;
    this.ready = new Promise((resolve, reject) => { this._resolveReady = resolve; this._rejectReady = reject; });
    this.ready.catch(() => {});
    this.stopped = false;
    endpoint.eventPort.on('message', (m) => this.onMessage(m));
    /** the LiveDriver data provider facade: subscriptions go to the brokerage */
    this.dataProvider = {
      clock: 'real',
      subscriptions: new Map(),
      engine: null,
      initialize: () => {},
      subscribe: (config) => { this.dataProvider.subscriptions.set(`${config.id}|${config.tickType}|${config.resolution}`, config); this.post('subscribe', config); },
      unsubscribe: (config) => { this.dataProvider.subscriptions.delete(`${config.id}|${config.tickType}|${config.resolution}`); this.post('unsubscribe', config); },
      start: () => this.post('start'),
      stop: () => this.stop(),
    };
  }

  attach(driver) { this.driver = driver; }

  /** the transport thread died: LEAN gets a brokerage Error message (the message handler ends the algorithm with a runtime error) */
  lost(message) {
    if (this.stopped) return;
    this.stopped = true;
    const driver = this.driver;
    if (!driver || driver.finished) return;
    try { driver.exports.BrokerEvent('message', JSON.stringify({ type: 'Error', code: 'transport', text: `the brokerage thread is gone, no order or data can reach the engine any more: ${message}` })); }
    catch (e) { driver.log('Error', `brokerage lost: ${e?.managed_stack ?? e?.stack ?? e}`); }
    driver.scheduleStep('brokerage-lost');
  }

  /** host imports for bootRuntime */
  hostImports() {
    return { brokerInvoke: (method, json) => this.invoke(method, json) };
  }

  invoke(method, json) {
    const args = json ? JSON.parse(json) : null;
    if (SYNC_METHODS.has(method)) {
      const value = this.sync.call(method, args, method === 'getHistory' ? this.historyTimeoutMs : this.syncTimeoutMs);
      if (method === 'connect' || method === 'info') this.info = { ...(this.info ?? {}), ...(value ?? {}) };
      return JSON.stringify(value ?? null);
    }
    this.post(method, args);
    return 'true';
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
      case 'log': driver?.log(m.level, m.message); break;
      case 'event':
        if (!driver || driver.finished) return;
        try { driver.exports.BrokerEvent(m.kind, JSON.stringify(m.payload ?? {})); }
        catch (e) { driver.log('Error', `brokerage event ${m.kind} failed: ${e?.managed_stack ?? e?.stack ?? e}`); }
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

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.post('stop');
  }
}
