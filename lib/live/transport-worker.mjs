/**
 * Worker thread hosting a LeanBrokerage instance (see transport.mjs). Protocol with the engine thread:
 *   engine → transport (eventPort): {t:'call', method, args}  placeOrder | requestCashBalance | reconcile | subscribe | unsubscribe | start | stop | disconnect
 *   engine → transport (syncPort):  {id, method, args}        info | connect | getCashBalance | getAccountHoldings | getOpenOrders | getOrder | getOrders | updateOrder | cancelOrder | getHistory | lookupSymbols  (SyncBridge)
 *   transport → engine (eventPort): {t:'event', kind, payload} | {t:'data', kind, symbolId, values, exchangeTime} | {t:'engine', method, args} | {t:'log', level, message} | {t:'ready', info} | {t:'heartbeat'} (every second once ready, round 107)
 */
import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { packTradeBars, packQuoteBars, packTicks } from './data-provider.mjs';
import { packHistory } from './history.mjs';
import { serveSyncRequests, markTransportDead, TRANSPORT_HEARTBEAT_MS } from './sync-bridge.mjs';

const { file, settings, projectDir, workspaceDir, config, endpoint } = workerData;
const { eventPort } = endpoint;


// this thread is going away: the engine thread may be parked in Atomics.wait on a call to it, and its owner (the parent of
// the engine worker, or the engine thread itself under --debug inspector) may be unable to write the dead marker in time,
// so the thread writes it on its own way out (round 104)
const goingAway = () => { try { if (endpoint.sab) markTransportDead(endpoint.sab); } catch {} };
process.on('exit', goingAway);

const post = (m, transfer) => eventPort.postMessage(m, transfer);
// the log lines travel with the events to the engine thread, which writes them; once the engine is gone (the kill switch)
// nobody reads that port, so they go to the parent instead
let engineGone = false;
const log = (level, message) => {
  const m = { t: 'log', level, message };
  if (engineGone) { try { parentPort.postMessage(m); } catch {} } else post(m);
};

// whatever kills this thread must reach the engine as `fatal` first: a readiness wait fails with the message instead of
// waiting for a `ready` that cannot come, and a running deployment ends with a runtime error naming the cause
const fatal = (e, where) => {
  const m = { t: 'fatal', message: `${where}: ${e?.message ?? String(e)}`, stack: e?.stack ?? '' };
  try { parentPort.postMessage(m); } catch {}
  try { post(m); } catch {}
  goingAway();
  setTimeout(() => process.exit(1), 50).unref();
};
process.on('uncaughtException', (e) => fatal(e, 'brokerage transport: uncaught exception'));
process.on('unhandledRejection', (e) => fatal(e, 'brokerage transport: unhandled rejection'));

/** The data provider half talks to a remote engine: pushes are batched per event loop turn and transferred */
class RemoteEngine {
  constructor() {
    this.dataFolder = config['data-folder'];
    this.config = config;
    this.pending = new Map();
    this.flushScheduled = false;
  }
  get state() { return null; }
  setTime(time) { post({ t: 'engine', method: 'setTime', args: [time instanceof Date ? time.getTime() : time] }); }
  step() { post({ t: 'engine', method: 'step', args: ['brokerage'] }); }
  stop() { post({ t: 'engine', method: 'requestStop', args: ['brokerage'] }); }
  command(json) { post({ t: 'engine', method: 'enqueueCommand', args: [typeof json === 'string' ? json : JSON.stringify(json)] }); }
  log(message) { log('Trace', String(message)); }
  pushTradeBars(symbolId, bars, { exchangeTime = false, periodMs } = {}) { return this.queue('tradeBars', symbolId, packTradeBars(bars, periodMs ?? 60_000), exchangeTime); }
  pushQuoteBars(symbolId, bars, { exchangeTime = false, periodMs } = {}) { return this.queue('quoteBars', symbolId, packQuoteBars(bars, periodMs ?? 60_000), exchangeTime); }
  pushTicks(symbolId, ticks, { exchangeTime = false } = {}) { return this.queue('ticks', symbolId, packTicks(ticks), exchangeTime); }
  queue(kind, symbolId, values, exchangeTime) {
    if (!values.length) return 0;
    activity();
    const key = `${kind}|${symbolId}|${exchangeTime ? 1 : 0}`;
    const entry = this.pending.get(key);
    if (entry) entry.chunks.push(values);
    else this.pending.set(key, { kind, symbolId, exchangeTime, chunks: [values] });
    if (!this.flushScheduled) { this.flushScheduled = true; setImmediate(() => this.flush()); }
    return values.length;
  }
  flush() {
    this.flushScheduled = false;
    for (const { kind, symbolId, exchangeTime, chunks } of this.pending.values()) {
      let values = chunks[0];
      if (chunks.length > 1) {
        values = new Float64Array(chunks.reduce((n, c) => n + c.length, 0));
        let offset = 0;
        for (const c of chunks) { values.set(c, offset); offset += c.length; }
      }
      post({ t: 'data', kind, symbolId, values, exchangeTime }, [values.buffer]);
    }
    this.pending.clear();
  }
}

let brokerage = null;
let info = null;
/**
 * LEAN order ids whose placeOrder() has not returned (round 110): an order on its way to the exchange is listed nowhere yet and
 * findable by no id, and the reconciliation of a reconnect falling inside that window took it for one the exchange had lost
 * and cancelled it in LEAN, while the exchange accepted it a moment later and worked it
 */
const placing = new Set();

function orderEventInvalid(order, message) {
  brokerage.emitOrderEvent({ orderId: order.id, status: 'Invalid', message, symbol: order.symbol });
}

// ---- the watchers of round 98: a silent link and orders without a report --------------------------------------------
let lastActivity = Date.now();
let silenced = false; // the watcher has spoken about the current silence
let silenceDisconnected = false; // ... and reported it as a lost link (a ping failed), to be followed by a reconnect
let watcherSpeaking = false; // the watcher's own messages are not signs of life from the brokerage
const pendingAcks = new Map(); // LEAN order id → {timer, returned}: an order placed whose first report has not come yet

/** every message from the brokerage (a push, an event) is a sign of life */
function activity() {
  lastActivity = Date.now();
  if (silenced) {
    silenced = false;
    if (silenceDisconnected) {
      silenceDisconnected = false;
      brokerage.emitReconnected(`${brokerage.name}: messages from the brokerage resumed`);
    } else {
      log('Trace', `${brokerage.name}: messages from the brokerage resumed`);
    }
  }
}

function ackSeen(orderId) {
  const pending = pendingAcks.get(orderId);
  if (pending === undefined) return;
  clearTimeout(pending.timer);
  pendingAcks.delete(orderId);
}

/**
 * armed before placeOrder() is awaited (round 104): a placeOrder() that never settles is the clearest case of "the exchange
 * may not have received it", and it used to be the one case the watcher could not see
 */
function expectAck(order) {
  const timeoutMs = Number(brokerage.orderAckTimeoutMs ?? info?.orderAckTimeoutMs ?? 0);
  if (!(timeoutMs > 0)) return;
  ackSeen(order.id);
  const pending = { returned: false, timer: null };
  pending.timer = setTimeout(() => {
    pendingAcks.delete(order.id);
    const seconds = Math.round(timeoutMs / 1000);
    brokerage.emitMessage('Warning', 'order-ack', pending.returned
      ? `${brokerage.name}: no report for order ${order.id} within ${seconds} s of placing it; the exchange may not have received it, or the brokerage does not emit its reports`
      : `${brokerage.name}: placeOrder() of order ${order.id} has not returned within ${seconds} s; the exchange may not have received it, and the brokerage will report nothing until the call settles`);
  }, timeoutMs).unref();
  pendingAcks.set(order.id, pending);
}

/** placeOrder() settled (either way): a later warning speaks of a missing report, not of a hung call */
function placeReturned(orderId) {
  const pending = pendingAcks.get(orderId);
  if (pending) pending.returned = true;
}

let silenceWatcher = null;

/**
 * Silence from the brokerage. With a ping(), a silence longer than heartbeatTimeoutMs is probed and a failed probe is a lost
 * link: emitDisconnected, then emitReconnected when messages resume. Without one (round 104) the silence is a Warning to
 * the strategy, not a disconnect: a quiet market (no ticks after the close) cannot be told from a lost link, and a
 * disconnect ends the algorithm at LEAN's reconnect deadline, which falls five minutes before the next open.
 */
function watchSilence() {
  const timeoutMs = Number(brokerage.heartbeatTimeoutMs ?? info?.heartbeatTimeoutMs ?? 0);
  if (!(timeoutMs > 0) || silenceWatcher) return;
  const canPing = typeof brokerage.ping === 'function';
  let probing = false;
  silenceWatcher = setInterval(async () => {
    if (probing || silenced || Date.now() - lastActivity < timeoutMs) return;
    probing = true;
    try {
      const seconds = Math.round((Date.now() - lastActivity) / 1000);
      if (!canPing) {
        silenced = true;
        watcherSpeaking = true;
        try { brokerage.emitMessage('Warning', 'silence', `${brokerage.name}: no messages from the brokerage for ${seconds} s (a quiet market, or a lost link: define ping() to have the link probed and a lost one reported as a disconnect)`); }
        finally { watcherSpeaking = false; }
        return;
      }
      // a ping that never answers is the lost link itself: it must not keep the watcher waiting
      let alive = false;
      try {
        alive = (await Promise.race([brokerage.ping(), new Promise((resolve) => setTimeout(() => resolve('timeout'), Math.max(100, timeoutMs / 2)).unref())])) === true;
      } catch (e) { log('Trace', `${brokerage.name}: ping failed: ${e?.message ?? e}`); }
      if (alive) { lastActivity = Date.now(); return; }
      if (Date.now() - lastActivity < timeoutMs) return; // something arrived meanwhile
      silenced = true;
      silenceDisconnected = true;
      watcherSpeaking = true;
      try { brokerage.emitDisconnected(`${brokerage.name}: no messages from the brokerage for ${seconds} s and ping() did not answer true`); }
      finally { watcherSpeaking = false; }
    } finally {
      probing = false;
    }
  }, Math.max(250, Math.floor(timeoutMs / 4)));
  silenceWatcher.unref();
}

// ---- the snapshot cache of round 99: the engine's synchronous account calls answered without a round trip ----------------
// LEAN asks for the cash, the holdings and the open orders synchronously (the cash sync, the reconciliation, a restart), and
// the engine thread is parked in Atomics.wait for the whole round trip to the exchange. With `snapshotMaxAgeMs` the transport
// keeps the last answer of each and serves it while it is young enough, refreshing in the background; an event that changes
// the account (a fill, an account change, a reconnect) throws the affected snapshots away so the next call is a real one.
const SNAPSHOT_METHODS = ['getCashBalance', 'getAccountHoldings', 'getOpenOrders'];
const MAX_LOOKUPS = 200; // orders looked up per reconciliation
const snapshots = new Map(); // method → {value, at}
const snapshotAsked = new Set();
// one generation per method, bumped by every invalidation (round 105): a refresh that was in flight when a fill landed
// carries the exchange's state from before the fill, and must not be kept as a fresh snapshot once forgetSnapshots ran
const snapshotGenerations = new Map(); // method → number
let snapshotRefresher = null;

function snapshotMaxAgeMs() { return Number(brokerage.snapshotMaxAgeMs ?? info?.snapshotMaxAgeMs ?? 0); }

async function snapshot(method) {
  const maxAge = snapshotMaxAgeMs();
  if (!(maxAge > 0)) return await brokerage[method]();
  snapshotAsked.add(method);
  const entry = snapshots.get(method);
  if (entry && Date.now() - entry.at <= maxAge) return entry.value;
  return await refreshSnapshot(method);
}

/**
 * Asks the brokerage and keeps the answer, stamped with the time the request was made (the exchange served it then, not
 * when the reply landed), unless the snapshot was invalidated while the request was in flight: then the answer goes to the
 * caller but is not kept, since an event changed the account after the exchange answered, and the next call must be real
 */
async function refreshSnapshot(method) {
  const generation = snapshotGenerations.get(method) ?? 0;
  const at = Date.now();
  const value = await brokerage[method]();
  if ((snapshotGenerations.get(method) ?? 0) === generation) snapshots.set(method, { value, at });
  else log('Trace', `${brokerage.name}: ${method} answered after the account changed, the answer is not kept as a snapshot`);
  return value;
}

function forgetSnapshots(...methods) {
  for (const m of methods.length ? methods : SNAPSHOT_METHODS) {
    snapshots.delete(m);
    snapshotGenerations.set(m, (snapshotGenerations.get(m) ?? 0) + 1);
  }
}

function watchSnapshots() {
  const maxAge = snapshotMaxAgeMs();
  if (!(maxAge > 0) || snapshotRefresher) return;
  let refreshing = false;
  snapshotRefresher = setInterval(async () => {
    if (refreshing || !brokerage.isConnected()) return;
    refreshing = true;
    try {
      for (const method of snapshotAsked) {
        const entry = snapshots.get(method);
        if (entry && Date.now() - entry.at < maxAge / 2) continue;
        try { await refreshSnapshot(method); } catch (e) { log('Trace', `${brokerage.name}: background ${method} failed: ${e?.message ?? e}`); }
      }
    } finally {
      refreshing = false;
    }
  }, Math.max(250, Math.floor(maxAge / 2)));
  snapshotRefresher.unref();
}

/** a placeOrder that failed on the way back (a timeout) may still have reached the exchange: ask before declaring it Invalid */
async function recoverPlacedOrder(order, failure) {
  if (!info?.lookupOrder) return false;
  let found = null;
  try { found = await brokerage.getOrder(order); } catch (e) { log('Error', `${brokerage.name}: getOrder after a failed placeOrder failed too: ${e?.message ?? e}`); }
  if (!found) return false;
  const filled = Number(found.filledQuantity ?? 0);
  brokerage.emitMessage('Warning', 'placeOrder', `${brokerage.name}: placeOrder of order ${order.id} failed (${failure}) but the exchange holds the order: it is kept`);
  brokerage.emitOrderEvent({ orderId: order.id, status: 'Submitted', brokerIds: found.brokerIds ?? [], message: 'recovered after a failed placeOrder' });
  if (filled !== 0 || found.status === 'Filled' || found.status === 'Canceled' || found.status === 'Invalid') {
    brokerage.emitOrderEvent({ orderId: order.id, status: found.status === 'Filled' || found.status === 'Canceled' || found.status === 'Invalid' ? found.status : 'PartiallyFilled', cumulativeFillQuantity: filled, averageFillPrice: found.averageFillPrice ?? 0, brokerIds: found.brokerIds ?? [], message: 'state read back from the exchange' });
  }
  return true;
}

/** JS brokerages hand bars/ticks back for history; LEAN gets the flat encodings of the push path */

async function handleSync(method, args) {
  switch (method) {
    case 'info': return { ...info, connected: brokerage.isConnected(), accountBaseCurrency: brokerage.accountBaseCurrency, accountInstantlyUpdated: !!brokerage.accountInstantlyUpdated };
    case 'connect':
      await brokerage.connect();
      return { ...info, connected: brokerage.isConnected(), accountBaseCurrency: brokerage.accountBaseCurrency, accountInstantlyUpdated: !!brokerage.accountInstantlyUpdated };
    case 'getCashBalance':
    case 'getAccountHoldings':
    case 'getOpenOrders': return await snapshot(method);
    case 'getOrder': return info?.lookupOrder ? (await brokerage.getOrder(args)) ?? null : null;
    case 'getOrders': return info?.lookupOrder ? (await brokerage.getOrders(args ?? [])).map((o) => o ?? null) : (args ?? []).map(() => null);
    case 'updateOrder':
    case 'cancelOrder':
      // answered to LEAN's transaction handler: false fails the request (BrokerageFailedToUpdateOrder / ...CancelOrder) and
      // the order keeps its fields and status, as with LEAN's own brokerages
      try {
        const ok = await brokerage[method](args);
        if (ok === false) brokerage.emitMessage('Warning', method, `${brokerage.name}: ${method} of order ${args.id} was refused`);
        return ok !== false;
      } catch (e) {
        brokerage.emitMessage('Warning', method, `${brokerage.name}: ${method} of order ${args.id} failed: ${e?.message ?? e}`);
        return false;
      }
    case 'getHistory': return packHistory(args, await brokerage.getHistory(args));
    case 'lookupSymbols': return await brokerage.lookupSymbols(args);
    default: throw new Error(`unknown synchronous brokerage call '${method}'`);
  }
}

async function handleCall(method, args) {
  switch (method) {
    case 'placeOrder':
      expectAck(args);
      placing.add(args.id);
      try {
        const ok = await brokerage.placeOrder(args);
        placeReturned(args.id);
        if (ok === false) orderEventInvalid(args, `${brokerage.name} rejected the order`);
      } catch (e) {
        placeReturned(args.id);
        if (!(await recoverPlacedOrder(args, e?.message ?? String(e)))) orderEventInvalid(args, `${brokerage.name}: placeOrder failed: ${e?.message ?? e}`);
      } finally {
        placing.delete(args.id);
      }
      return;
    case 'updateOrder':
    case 'cancelOrder':
      // older engines post these; the answer is not awaited there
      await handleSync(method, args);
      return;
    case 'subscribe':
    case 'unsubscribe':
      // a stream the brokerage refuses or fails (a symbol the venue does not list) is a Warning to the strategy, and the
      // other streams and the deployment go on, as the live driver does for a data provider module (round 105)
      try { await brokerage[method](args); }
      catch (e) { brokerage.emitMessage('Warning', method, `${brokerage.name}: ${method} of ${args?.value ?? args?.id ?? 'a stream'} failed: ${e?.message ?? e}`); }
      return;
    case 'requestCashBalance':
      // the engine's cash sync without a blocking call (round 100): the answer is the cashBalances event. An answer that is
      // not a list is a failed attempt (round 105), as upstream treats a null from GetCashBalance: an empty list is an
      // account with nothing in it, no list is no answer, and must not zero the cash book
      try {
        const balances = await snapshot('getCashBalance');
        if (!Array.isArray(balances)) throw new Error(`getCashBalance() returned ${balances === null ? 'null' : typeof balances} instead of a list`);
        brokerage.transport.emit('cashBalances', { balances });
      }
      catch (e) { brokerage.transport.emit('cashBalances', { error: e?.message ?? String(e) }); }
      return;
    case 'reconcile': {
      // the reconciliation after a reconnect without a blocking call: the brokerage's open orders, the state of every LEAN order
      // gone from them (getOrders, the class's own or getOrder one by one, at most MAX_LOOKUPS), the positions; one event back
      const all = Array.isArray(args?.orders) ? args.orders : [];
      // an order whose placeOrder() is still pending is left to its own report: the engine works through `asked` only
      const inFlight = all.filter((o) => placing.has(o.id));
      for (const o of inFlight) log('Trace', `${brokerage.name}: order ${o.id} is in flight (placeOrder() has not returned), the reconciliation leaves it to its own report`);
      const orders = all.filter((o) => !placing.has(o.id));
      const payload = { asked: orders.map((o) => o.id), inFlight: inFlight.map((o) => o.id) };
      let open;
      try { open = await refreshSnapshot('getOpenOrders'); }
      catch (e) { brokerage.transport.emit('reconcile', { ...payload, error: e?.message ?? String(e) }); return; }
      if (!Array.isArray(open)) {
        brokerage.transport.emit('reconcile', { ...payload, error: `getOpenOrders() returned ${open === null ? 'null' : typeof open} instead of a list` });
        return;
      }
      payload.openOrders = open;
      const listed = (o) => open.some((b) => (b.id > 0 && b.id === o.id) || (b.brokerIds ?? []).some((id) => (o.brokerIds ?? []).includes(id)));
      const missing = orders.filter((o) => !listed(o));
      const batch = missing.slice(0, MAX_LOOKUPS);
      payload.skipped = missing.length - batch.length;
      payload.lookedUp = [];
      if (info?.lookupOrder && batch.length) {
        try {
          const found = await brokerage.getOrders(batch);
          payload.lookedUp = batch.map((o, i) => ({ id: o.id, order: Array.isArray(found) ? found[i] ?? null : null }));
        } catch (e) {
          // a lookup that failed is not a lookup that found nothing (review of round 110): the engine used to read the empty
          // list as "the exchange has no such orders" and cancelled every one of them in LEAN, while the exchange may have
          // filled them (a dark fill) or still work them; it now leaves them alone and warns the strategy
          payload.lookupFailed = e?.message ?? String(e);
          log('Error', `${brokerage.name}: getOrders(${batch.length}) failed during the reconciliation: ${e?.message ?? e}`);
        }
      }
      try { payload.holdings = await refreshSnapshot('getAccountHoldings'); }
      catch (e) { payload.holdingsError = e?.message ?? String(e); }
      brokerage.transport.emit('reconcile', payload);
      return;
    }
    case 'start':
      try { await brokerage.start?.(); }
      catch (e) { brokerage.emitMessage('Error', 'start', `${brokerage.name}: start failed: ${e?.stack ?? e}`); }
      // the stream begins here: the silence watcher counts from now, not from the thread's start (the engine boots first)
      lastActivity = Date.now();
      watchSilence();
      watchSnapshots();
      return;
    case 'stop':
      // the watchers of the deployment end with it: nothing fires into a port the engine has left
      for (const pending of pendingAcks.values()) clearTimeout(pending.timer);
      pendingAcks.clear();
      if (silenceWatcher) { clearInterval(silenceWatcher); silenceWatcher = null; }
      if (snapshotRefresher) { clearInterval(snapshotRefresher); snapshotRefresher = null; }
      try { await brokerage.stop?.(); } catch (e) { log('Error', `${brokerage.name}: stop failed: ${e?.message ?? e}`); }
      post({ t: 'stopped' }); // the engine job waits for this before it ends, so the brokerage's stop() runs to completion
      return;
    case 'disconnect':
      try { await brokerage.disconnect(); } catch (e) { log('Error', `${brokerage.name}: disconnect failed: ${e?.message ?? e}`); }
      return;
    default: log('Error', `brokerage transport: unknown call '${method}'`);
  }
}

try {
  // the loader, the environment and the live exports are imported here so that a broken installation (a missing dependency
  // of the package) ends as `fatal` with its message, not as a thread that dies before it can say anything
  const [{ ClientLoader }, { applyWorkspaceConfigs, loadDotEnv }, { pickBrokerageClass, describeBrokerage }, { LIVE_ALIASES }] = await Promise.all([
    import('../loader/client-loader.mjs'), import('../loader/project-env.mjs'), import('./brokerage.mjs'), import('./exports.mjs'),
  ]);
  loadDotEnv({ workspaceDir, projectDir });
  const loader = new ClientLoader({ projectDir, workspaceDir, library: {}, aliases: { ...LIVE_ALIASES } });
  try { await applyWorkspaceConfigs(loader); } catch (e) { log('Trace', `brokerage transport: workspace configs skipped: ${e?.message ?? e}`); }
  const cls = pickBrokerageClass(loader.loadFile(file), file);
  info = describeBrokerage(cls);
  brokerage = new cls(settings ?? {});
  if (!brokerage.subscriptions) brokerage.subscriptions = new Map();
  const engine = new RemoteEngine();
  brokerage.transport = {
    emit: (kind, payload) => {
      if (kind === 'orderEvent') ackSeen(payload?.orderId);
      else if (kind === 'orderEvents') for (const e of payload?.events ?? []) ackSeen(e?.orderId);
      // what the event changes must not be served from a snapshot taken before it
      if (kind === 'orderEvent' || kind === 'orderEvents' || kind === 'optionAssignment') forgetSnapshots('getOpenOrders', 'getAccountHoldings', 'getCashBalance');
      else if (kind === 'accountChanged') forgetSnapshots('getCashBalance', 'getAccountHoldings');
      else if (kind === 'disconnected' || kind === 'reconnected' || kind === 'newBrokerageOrder' || kind === 'delisting') forgetSnapshots();
      // a sign of life is traffic from the venue (data, an order or account event, a reconnect), not a message the brokerage
      // writes about itself: a warning about its own socket must not keep the silence watcher quiet (round 105)
      if (kind !== 'disconnected' && kind !== 'message' && !watcherSpeaking) activity();
      post({ t: 'event', kind, payload });
    },
    log,
  };
  brokerage.engine = engine;
  await brokerage.initialize?.(engine);
  serveSyncRequests(endpoint, handleSync);
  eventPort.on('message', (m) => {
    if (m?.t !== 'call') return;
    // a call that throws is that call's failure, not the thread's: before round 105 the rejection went unhandled, the thread
    // ended as `fatal` and the deployment with it
    handleCall(m.method, m.args).catch((e) => log('Error', `brokerage transport: ${m.method} failed: ${e?.stack ?? e}`));
  });
  parentPort.on('message', async (m) => {
    if (m?.t === 'killSwitch') {
      engineGone = true;
      log('Error', `brokerage transport: the engine is gone, running the kill switch (${info.killSwitch})`);
      try {
        // a fresh instance (the cold kill switch of the process host) has not been connected by the engine's setup
        if (!brokerage.isConnected()) {
          await Promise.race([brokerage.connect(), new Promise((_, reject) => setTimeout(() => reject(new Error('connect() did not finish within 30 s')), 30_000).unref())]);
        }
        await brokerage.killSwitch();
      } catch (e) { log('Error', `kill switch failed: ${e?.message ?? e}`); }
      parentPort.postMessage({ t: 'killed' });
    }
  });
  parentPort.postMessage({ t: 'ready', info });
  post({ t: 'ready', info });
  // the sign of life of this thread (round 107): the engine's adapter takes a silence longer than live-brokerage-transport-timeout
  // for a frozen thread (a synchronous loop inside the brokerage, which sends nothing else and reads nothing) and ends the
  // deployment with a message, instead of stepping on a dead link until the maximum runtime
  // the parent (the owner of this thread) hears it too: a kill switch asked of a frozen thread is never run, and the owner
  // then runs it with a fresh instance instead of waiting the whole kill switch timeout for a confirmation that cannot come
  setInterval(() => { post({ t: 'heartbeat' }); try { parentPort.postMessage({ t: 'heartbeat' }); } catch {} }, TRANSPORT_HEARTBEAT_MS).unref();
  log('Trace', `brokerage transport: ${info.brokerageName} loaded from ${path.basename(file)}${brokerage.isTestnet ? ' [TESTNET]' : ''}${brokerage.endpoint ? ` (endpoint ${typeof brokerage.endpoint === 'string' ? brokerage.endpoint : JSON.stringify(brokerage.endpoint)})` : ''}`);
} catch (e) {
  parentPort.postMessage({ t: 'fatal', message: e?.message ?? String(e), stack: e?.stack ?? '' });
  post({ t: 'fatal', message: e?.message ?? String(e), stack: e?.stack ?? '' });
}
