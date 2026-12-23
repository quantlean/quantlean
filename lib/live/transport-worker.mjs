/**
 * Worker thread hosting a LeanBrokerage instance (see transport.mjs). Protocol with the engine thread:
 *   engine → transport (eventPort): {t:'call', method, args}  placeOrder | updateOrder | cancelOrder | subscribe | unsubscribe | start | stop | disconnect
 *   engine → transport (syncPort):  {id, method, args}        info | connect | getCashBalance | getAccountHoldings | getOpenOrders | getHistory | lookupSymbols  (SyncBridge)
 *   transport → engine (eventPort): {t:'event', kind, payload} | {t:'data', kind, symbolId, values, exchangeTime} | {t:'engine', method, args} | {t:'log', level, message} | {t:'ready', info}
 */
import { parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { ClientLoader } from '../loader/client-loader.mjs';
import { applyWorkspaceConfigs, loadDotEnv } from '../loader/project-env.mjs';
import { packTradeBars, packQuoteBars, packTicks } from './data-provider.mjs';
import { pickBrokerageClass, describeBrokerage } from './brokerage.mjs';
import { serveSyncRequests } from './sync-bridge.mjs';
import { LIVE_EXPORTS } from './exports.mjs';

const { file, settings, projectDir, workspaceDir, config, endpoint } = workerData;
const { eventPort } = endpoint;

const post = (m, transfer) => eventPort.postMessage(m, transfer);
const log = (level, message) => { post({ t: 'log', level, message }); };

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

function orderEventInvalid(order, message) {
  brokerage.emitOrderEvent({ orderId: order.id, status: 'Invalid', message, symbol: order.symbol });
}

/** JS brokerages hand bars/ticks back for history; LEAN gets the flat encodings of the push path */
function packHistory(request, answer) {
  if (answer == null) return null;
  const exchangeTime = !Array.isArray(answer) && answer.exchangeTime === true;
  const rows = Array.isArray(answer) ? answer : (answer.bars ?? answer.ticks ?? answer.values ?? []);
  if (!rows.length) return { kind: null, values: [], exchangeTime };
  if (rows[0] instanceof Float64Array || typeof rows[0] === 'number') return { kind: answer.kind ?? null, values: Array.from(rows), exchangeTime };
  const kind = (!Array.isArray(answer) && answer.kind) || (request.resolution === 'Tick' ? 'ticks' : request.dataType === 'QuoteBar' || request.tickType === 'Quote' ? 'quoteBars' : 'tradeBars');
  const packed = kind === 'ticks' ? packTicks(rows) : kind === 'quoteBars' ? packQuoteBars(rows, request.periodMs) : packTradeBars(rows, request.periodMs);
  return { kind, values: Array.from(packed), exchangeTime };
}

async function handleSync(method, args) {
  switch (method) {
    case 'info': return { ...info, connected: brokerage.isConnected(), accountBaseCurrency: brokerage.accountBaseCurrency, accountInstantlyUpdated: !!brokerage.accountInstantlyUpdated };
    case 'connect':
      await brokerage.connect();
      return { ...info, connected: brokerage.isConnected(), accountBaseCurrency: brokerage.accountBaseCurrency, accountInstantlyUpdated: !!brokerage.accountInstantlyUpdated };
    case 'getCashBalance': return await brokerage.getCashBalance();
    case 'getAccountHoldings': return await brokerage.getAccountHoldings();
    case 'getOpenOrders': return await brokerage.getOpenOrders();
    case 'getHistory': return packHistory(args, await brokerage.getHistory(args));
    case 'lookupSymbols': return await brokerage.lookupSymbols(args);
    default: throw new Error(`unknown synchronous brokerage call '${method}'`);
  }
}

async function handleCall(method, args) {
  switch (method) {
    case 'placeOrder':
      try {
        const ok = await brokerage.placeOrder(args);
        if (ok === false) orderEventInvalid(args, `${brokerage.name} rejected the order`);
      } catch (e) { orderEventInvalid(args, `${brokerage.name}: placeOrder failed: ${e?.message ?? e}`); }
      return;
    case 'updateOrder':
    case 'cancelOrder':
      try {
        const ok = await brokerage[method](args);
        if (ok === false) brokerage.emitMessage('Warning', method, `${brokerage.name}: ${method} of order ${args.id} was refused`);
      } catch (e) { brokerage.emitMessage('Warning', method, `${brokerage.name}: ${method} of order ${args.id} failed: ${e?.message ?? e}`); }
      return;
    case 'subscribe': brokerage.subscribe(args); return;
    case 'unsubscribe': brokerage.unsubscribe(args); return;
    case 'start':
      try { await brokerage.start?.(); }
      catch (e) { brokerage.emitMessage('Error', 'start', `${brokerage.name}: start failed: ${e?.stack ?? e}`); }
      return;
    case 'stop':
      try { await brokerage.stop?.(); } catch (e) { log('Error', `${brokerage.name}: stop failed: ${e?.message ?? e}`); }
      return;
    case 'disconnect':
      try { await brokerage.disconnect(); } catch (e) { log('Error', `${brokerage.name}: disconnect failed: ${e?.message ?? e}`); }
      return;
    default: log('Error', `brokerage transport: unknown call '${method}'`);
  }
}

try {
  loadDotEnv({ workspaceDir, projectDir });
  const loader = new ClientLoader({ projectDir, workspaceDir, library: {}, aliases: { 'qc-lean/live': LIVE_EXPORTS } });
  try { await applyWorkspaceConfigs(loader); } catch (e) { log('Trace', `brokerage transport: workspace configs skipped: ${e?.message ?? e}`); }
  const cls = pickBrokerageClass(loader.loadFile(file), file);
  info = describeBrokerage(cls);
  brokerage = new cls(settings ?? {});
  if (!brokerage.subscriptions) brokerage.subscriptions = new Map();
  const engine = new RemoteEngine();
  brokerage.transport = { emit: (kind, payload) => post({ t: 'event', kind, payload }), log };
  brokerage.engine = engine;
  await brokerage.initialize?.(engine);
  serveSyncRequests(endpoint, handleSync);
  eventPort.on('message', (m) => { if (m?.t === 'call') handleCall(m.method, m.args); });
  parentPort.on('message', async (m) => {
    if (m?.t === 'killSwitch') {
      log('Error', `brokerage transport: the engine is gone, running the kill switch (${info.killSwitch})`);
      try { await brokerage.killSwitch(); } catch (e) { log('Error', `kill switch failed: ${e?.message ?? e}`); }
      parentPort.postMessage({ t: 'killed' });
    }
  });
  parentPort.postMessage({ t: 'ready', info });
  post({ t: 'ready', info });
  log('Trace', `brokerage transport: ${info.brokerageName} loaded from ${path.basename(file)}`);
} catch (e) {
  parentPort.postMessage({ t: 'fatal', message: e?.message ?? String(e), stack: e?.stack ?? '' });
  post({ t: 'fatal', message: e?.message ?? String(e), stack: e?.stack ?? '' });
}
