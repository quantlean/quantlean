/**
 * JavaScript brokerages (PLAN §7.2): the JS half of LEAN's IBrokerage. A brokerage module (TS/JS, loaded through the
 * ClientLoader) exports a class extending LeanBrokerage; `quantlean live deploy --brokerage <name|module>` runs it in its own
 * worker thread (the transport, lib/live/transport-worker.mjs) next to the engine thread:
 *   - placeOrder is fire-and-forget from the engine's point of view: the outcome is reported with emitOrderEvent
 *     (Submitted → Filled / Canceled / Invalid), like LEAN's asynchronous brokerages; updateOrder and cancelOrder are
 *     awaited (round 98), so a refusal fails LEAN's request instead of leaving LEAN and the exchange disagreeing;
 *   - account methods (connect, getCashBalance, getAccountHoldings, getOpenOrders, getHistory, lookupSymbols) answer
 *     synchronous LEAN calls through the SyncBridge: the engine waits for the promise;
 *   - market data goes through the LeanDataProvider half (subscribe/unsubscribe, pushTicks/pushTradeBars/pushQuoteBars)
 *     when the class has `providesData` (default true); a separate --data-provider-live module can replace it.
 * `static options` describe the settings (CLI flags → env → lean.json → prompt) the constructor receives.
 */
import { LeanDataProvider } from './data-provider.mjs';

export class LeanBrokerage extends LeanDataProvider {
  /** value for `--brokerage` (lean-cli style display name) */
  static brokerageName = 'JsBrokerage';
  /** @type {import('../../types/live').BrokerageOption[]} settings → CLI flags / env / lean.json keys */
  static options = [];
  /** LEAN brokerage model (QuantConnect.Brokerages.BrokerageName value) applied to the algorithm */
  static brokerageModel = 'Default';
  /** 'Margin' | 'Cash' */
  static accountType = 'Margin';
  /** the brokerage streams the market data of the subscriptions (no --data-provider-live needed) */
  static providesData = true;
  /** getHistory answers LEAN history requests (warm up, this.history()) before the data folder is tried */
  static providesHistory = false;
  /** lookupSymbols answers universe selection (option/future chains) */
  static providesSymbolLookup = false;
  /** after emitReconnected: LEAN open orders missing at the brokerage are cancelled, unknown brokerage orders are reported */
  static reconcileOnReconnect = false;
  /**
   * 0 disables it; otherwise this many ms without a message from the brokerage (a push, an event) is a silence the transport
   * acts on: with a `ping()` on the class the link is probed, and a probe that does not answer true is a lost link
   * (`emitDisconnected` for the brokerage, `emitReconnected` once messages resume); without one the silence is a Warning to
   * the strategy, never a disconnect, since a quiet market cannot be told from a lost link and a disconnect ends the
   * algorithm at LEAN's reconnect deadline
   */
  static heartbeatTimeoutMs = 0;
  /**
   * an order placed without a single report within this many ms gets a Warning to the strategy (0 disables it); the timer
   * runs from the moment placeOrder() is called, so a call that never settles is reported too
   */
  static orderAckTimeoutMs = 30_000;
  /**
   * 0 disables it; otherwise the transport answers the engine's synchronous getCashBalance / getAccountHoldings /
   * getOpenOrders from a snapshot at most this many ms old, refreshed in the background, so the engine thread is not parked
   * for a round trip; a fill, an account change or a reconnect throws the affected snapshots away
   */
  static snapshotMaxAgeMs = 0;
  /** what to do when the engine thread dies: 'cancel-orders' | 'liquidate' | 'none' */
  static killSwitch = 'cancel-orders';
  /**
   * the venue has a testnet (sandbox): `quantlean live deploy --testnet` (env <SLUG>_TESTNET, lean.json "<slug>-testnet") adds the
   * implicit boolean setting `testnet`; the instance reads it as `this.isTestnet` and picks `this.endpoint` from `static endpoints`
   */
  static testnet = false;
  /** @type {{live: any, testnet?: any} | null} per-mode connection details (URLs, ...), resolved by `endpoint` */
  static endpoints = null;

  accountBaseCurrency = 'USD';
  /**
   * true when the balances the brokerage pushes with emitAccountChanged are the account's truth: LEAN then sets the cash
   * book from them at once; false (the default, as for most of LEAN's brokerages) leaves the pushes logged only and the
   * balances to the daily cash sync
   */
  accountInstantlyUpdated = false;
  /** @type {{emit(kind: string, payload: any): void, log(level: string, message: string): void} | null} set by the transport */
  transport = null;

  /** @param {Record<string, string>} settings values of `static options` */
  constructor(settings = {}) {
    super();
    this.settings = settings;
  }

  get name() { return this.constructor.brokerageName; }
  /** `--testnet` (or env/lean.json) was given and the class declares `static testnet = true` */
  get isTestnet() { return this.constructor.testnet === true && isTruthy(this.settings?.testnet); }
  /** `static endpoints.testnet` in testnet mode, `static endpoints.live` otherwise (null when the class declares none) */
  get endpoint() {
    const endpoints = this.constructor.endpoints;
    if (!endpoints) return null;
    return this.isTestnet ? (endpoints.testnet ?? null) : (endpoints.live ?? null);
  }

  // ---- contract (override) ----------------------------------------------------------------------------------------
  async connect() {}
  async disconnect() {}
  isConnected() { return true; }
  /** @returns {Promise<boolean>} false → the order is reported Invalid */
  async placeOrder(order) { throw new Error(`${this.name}: placeOrder is not implemented`); }
  /**
   * awaited by the engine: false (or a rejection) fails LEAN's update request (BrokerageFailedToUpdateOrder, an order event
   * "Brokerage failed to update order"); as in LEAN itself the fields are already applied to LEAN's copy of the order
   */
  async updateOrder(order) { return false; }
  /** awaited by the engine: false (or a rejection) fails LEAN's cancel request and the order keeps its status */
  async cancelOrder(order) { return false; }
  /**
   * Optional: the state of one order at the brokerage, by `brokerIds`, or by the LEAN `id` sent as the client order id when
   * they are empty (a `placeOrder` that failed on the way back). Returns an OrderSnapshot with `status`, `filledQuantity`
   * (signed, cumulative) and `averageFillPrice`, or null when the brokerage has no such order. Used by the reconciliation
   * after a reconnect (an order gone from the open ones may have filled, not been cancelled) and by a failed `placeOrder`.
   * @returns {Promise<import('../../types/live').OrderSnapshot | null>}
   */
  async getOrder(order) { return null; }
  /**
   * Optional: the state of several orders at once (the reconciliation asks for every order of LEAN that the brokerage no
   * longer lists as open, in one call). Default: `getOrder` for each, one after the other. Returns an array aligned with
   * the argument, null where the brokerage has no such order.
   * @returns {Promise<(import('../../types/live').OrderSnapshot | null)[]>}
   */
  async getOrders(orders) {
    const found = [];
    for (const order of orders) found.push((await this.getOrder(order)) ?? null);
    return found;
  }
  /** @returns {Promise<import('../../types/live').CashAmountInput[]>} */
  async getCashBalance() { return []; }
  /** @returns {Promise<import('../../types/live').HoldingSnapshot[]>} */
  async getAccountHoldings() { return []; }
  /** @returns {Promise<import('../../types/live').OrderSnapshot[]>} */
  async getOpenOrders() { return []; }
  /** @returns {Promise<any>} bars/ticks (array, or {bars|ticks, exchangeTime}) or null when unavailable */
  async getHistory(request) { return null; }
  /** @returns {Promise<import('../../types/live').SymbolSnapshot[]>} */
  async lookupSymbols(request) { return []; }

  /**
   * Engine thread lost (crash): default cancels the open orders, or liquidates, per `static killSwitch`. It may run in a fresh
   * instance that placed none of the orders (the engine process died with its transport, or the thread was frozen), so
   * `cancelOrder` must find an order by its `brokerIds` (what `getOpenOrders` reported), not in a memory of its own
   * placements. A cancellation the exchange refuses (`cancelOrder` returning false) or that throws is said in the log, and so
   * is the count of what was done (round 110: the refusals used to pass in silence, and a kill switch that cancelled nothing
   * read as one that ran).
   */
  async killSwitch() {
    const mode = this.constructor.killSwitch ?? 'cancel-orders';
    if (mode === 'none') return;
    const log = (level, message) => this.transport?.log(level, `${this.name}: kill switch: ${message}`);
    const describe = (order) => `${order.id} (${(order.brokerIds ?? []).join(',') || 'no broker id'}${order.symbol?.value ? `, ${order.symbol.value}` : ''})`;
    const open = await this.getOpenOrders();
    let cancelled = 0;
    for (const order of open) {
      try {
        const ok = await this.cancelOrder(order);
        if (ok === false) log('Error', `the cancellation of order ${describe(order)} was refused (cancelOrder returned false); an instance that did not place the order must find it by its brokerIds`);
        else cancelled++;
      } catch (e) { log('Error', `the cancellation of order ${describe(order)} failed: ${e?.message ?? e}`); }
    }
    log(cancelled === open.length ? 'Trace' : 'Error', `${cancelled} of ${open.length} open order(s) cancelled`);
    if (mode !== 'liquidate') return;
    const holdings = await this.getAccountHoldings();
    let id = -1;
    let liquidated = 0;
    let positions = 0;
    for (const h of holdings) {
      if (!h.quantity) continue;
      positions++;
      try {
        const ok = await this.placeOrder({ id: id--, brokerIds: [], symbol: h.symbol, type: 'Market', quantity: -h.quantity, absoluteQuantity: Math.abs(h.quantity),
          direction: h.quantity > 0 ? 'Sell' : 'Buy', status: 'New', time: Date.now(), tag: 'kill switch', timeInForce: 'GoodTilCanceled', price: 0, priceCurrency: this.accountBaseCurrency, contingentId: 0, securityType: h.symbol?.securityType ?? 'Equity' });
        if (ok === false) log('Error', `the liquidation of ${h.quantity} ${h.symbol?.value ?? ''} was refused (placeOrder returned false)`);
        else liquidated++;
      } catch (e) { log('Error', `the liquidation of ${h.quantity} ${h.symbol?.value ?? ''} failed: ${e?.message ?? e}`); }
    }
    log(liquidated === positions ? 'Trace' : 'Error', `${liquidated} of ${positions} position(s) liquidated`);
  }

  // ---- events to the engine ---------------------------------------------------------------------------------------
  /**
   * An order report. `orderId` is the LEAN id the order was placed with; for an order the brokerage knows only by its own ids
   * (one open at the brokerage before the deployment, which LEAN numbered at start) pass `orderId: 0` with `brokerIds`, and
   * the engine finds the order through them. Without `time` the event is stamped with the engine's clock (the manual clock
   * of a replay included), not the transport's wall clock.
   * @param {import('../../types/live').OrderEventInput} e
   */
  emitOrderEvent(e) { this.emit('orderEvent', { ...e }); }
  emitOrderEvents(events) { this.emit('orderEvents', { events: events.map((e) => ({ ...e })) }); }
  emitOrderIdChanged(orderId, brokerIds) { this.emit('orderIdChanged', { orderId, brokerIds }); }
  /**
   * A balance pushed by the brokerage. LEAN moves the cash book on it only when the instance declares
   * `accountInstantlyUpdated = true` (BrokerageTransactionHandler.HandleAccountChanged); otherwise the event is logged and
   * the balances follow the daily cash sync. Declare it when the pushes are the truth of the account.
   */
  emitAccountChanged(currency, cashBalance) { this.emit('accountChanged', { currency, cashBalance }); }
  /** @param {'Information'|'Warning'|'Error'|'Disconnect'|'Reconnect'|'ActionRequired'} type */
  emitMessage(type, code, text) { this.emit('message', { type, code: String(code ?? ''), text }); }
  emitDisconnected(text) { this.emit('disconnected', { text }); }
  emitReconnected(text) { this.emit('reconnected', { text }); }
  emitOptionAssignment(e) { this.emit('optionAssignment', { ...e, isAssignment: true }); }
  emitDelisting(symbol) { this.emit('delisting', { symbol }); }
  emitNewBrokerageOrder(order) { this.emit('newBrokerageOrder', { order }); }

  emit(kind, payload) {
    if (!this.transport) throw new Error(`${this.name}: not attached to the engine (emit ${kind} before start)`);
    this.transport.emit(kind, payload);
  }

  /** host log (log.txt of the deployment) */
  log(message) { this.transport?.log('Trace', `${this.name}: ${message}`); }
}

export function isTruthy(value) {
  return value === true || /^(true|1|yes|on)$/i.test(String(value ?? '').trim());
}

/** lean.json key / env prefix of a brokerage name: "Sim Exchange" → "sim-exchange" */
export function brokerageSlug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** the implicit `testnet` setting of a brokerage with `static testnet = true` (unless its options define one) */
export function testnetOption(brokerageName) {
  const slug = brokerageSlug(brokerageName);
  return {
    name: 'testnet', type: 'boolean', flag: '--testnet', env: `${slug.replace(/-/g, '_').toUpperCase()}_TESTNET`, configKey: `${slug}-testnet`,
    help: `Trade on the testnet (sandbox) of ${brokerageName} instead of the live venue`, required: false, default: 'false', implicit: true,
  };
}

/** Static description of a brokerage class (what the CLI and the engine need before an instance exists) */
export function describeBrokerage(cls) {
  const proto = cls.prototype ?? {};
  const name = cls.brokerageName ?? cls.name;
  const declared = Array.isArray(cls.options) ? cls.options : [];
  const options = cls.testnet === true && !declared.some((o) => o.name === 'testnet') ? [...declared, testnetOption(name)] : declared;
  return {
    brokerageName: name,
    options,
    testnet: cls.testnet === true,
    endpoints: cls.endpoints ?? null,
    brokerageModel: cls.brokerageModel ?? 'Default',
    accountType: cls.accountType ?? 'Margin',
    providesData: cls.providesData !== false,
    providesHistory: cls.providesHistory === true || (proto.getHistory && proto.getHistory !== LeanBrokerage.prototype.getHistory && cls.providesHistory !== false),
    lookupSymbols: cls.providesSymbolLookup === true,
    reconcileOnReconnect: cls.reconcileOnReconnect === true,
    lookupOrder: (typeof proto.getOrder === 'function' && proto.getOrder !== LeanBrokerage.prototype.getOrder)
      || (typeof proto.getOrders === 'function' && proto.getOrders !== LeanBrokerage.prototype.getOrders),
    heartbeatTimeoutMs: Number(cls.heartbeatTimeoutMs) > 0 ? Number(cls.heartbeatTimeoutMs) : 0,
    orderAckTimeoutMs: Number(cls.orderAckTimeoutMs ?? 30_000) > 0 ? Number(cls.orderAckTimeoutMs ?? 30_000) : 0,
    snapshotMaxAgeMs: Number(cls.snapshotMaxAgeMs) > 0 ? Number(cls.snapshotMaxAgeMs) : 0,
    killSwitch: cls.killSwitch ?? 'cancel-orders',
  };
}

/** Resolves the brokerage class of a loaded module: default export, or the first class with placeOrder on its prototype */
export function pickBrokerageClass(moduleExports, file) {
  const candidates = [];
  if (moduleExports?.default) candidates.push(moduleExports.default);
  for (const [name, value] of Object.entries(moduleExports ?? {})) if (name !== 'default') candidates.push(value);
  for (const c of candidates) {
    if (typeof c === 'function' && typeof c.prototype?.placeOrder === 'function') return c;
  }
  throw new Error(`quantlean: ${file} does not export a brokerage (a class extending LeanBrokerage)`);
}

export const PAPER_BROKERAGE_NAMES = ['paper trading', 'paperbrokerage', 'paper'];

export function isPaperBrokerage(spec) {
  return PAPER_BROKERAGE_NAMES.includes(String(spec ?? '').trim().toLowerCase());
}
