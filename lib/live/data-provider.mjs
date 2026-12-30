/**
 * Live data providers: the JavaScript side of LEAN's IDataQueueHandler. The engine (C#, NodeDataQueueHandler) tells the
 * provider which streams the algorithm subscribed to; the provider pushes ticks or bars for them and they reach the
 * algorithm through the same AggregationManager path as data from a LEAN brokerage.
 *
 * A provider is a module (TS/JS, loaded through the ClientLoader like the strategy) whose default export is a class
 * extending LeanDataProvider (or any object with the same methods). `quantlean live deploy --data-provider-live <module>`
 * resolves a path, or `modules/<name>.data.{ts,js}` / `modules/<name>.{ts,js}` in the project and the workspace.
 *
 * Clocks:
 *   - 'real' (default): the engine runs on wall clock time, the driver steps it every `live-step-interval` ms (and right
 *     after pushed data when `live-step-on-data` is set); the provider pushes data as it arrives from its source.
 *   - 'manual': the provider owns time (replays, tests): it calls engine.setTime(t), pushes the data ending at t and calls
 *     engine.step(). Scheduled events fire by that clock. The provider ends the run with engine.stop(), or leaves it
 *     waiting for a `quantlean live stop`.
 */

const TICK_TYPES = { trade: 0, quote: 1, openInterest: 2, openinterest: 2 };

export class LeanDataProvider {
  /** @type {'real'|'manual'} */
  clock = 'real';
  /** @type {import('./driver.mjs').LiveEngine | null} set by the driver before the engine starts */
  engine = null;
  /** active subscriptions by symbol id */
  subscriptions = new Map();

  /** Called before the engine starts (the manual clock can be set here: engine.setTime(start)) */
  initialize(engine) {
    this.engine = engine;
  }

  /** The algorithm subscribed to a stream (several configs can share a symbol: trade + quote, or several resolutions) */
  subscribe(config) {
    const list = this.subscriptions.get(config.id) ?? [];
    list.push(config);
    this.subscriptions.set(config.id, list);
    this.onSubscribe?.(config);
  }

  unsubscribe(config) {
    // one subscription of the engine is one entry here (round 105): LEAN subscribes an internal feed next to a user's for
    // the underlying of an option, of the same shape, and removing one of the two must leave the other streaming; the
    // engine tells them apart with isInternalFeed, and without that flag the first entry of the shape goes
    const list = this.subscriptions.get(config.id) ?? [];
    const sameShape = (c) => c.resolution === config.resolution && c.tickType === config.tickType && c.dataType === config.dataType;
    let index = list.findIndex((c) => sameShape(c) && c.isInternalFeed === config.isInternalFeed);
    if (index < 0) index = list.findIndex(sameShape);
    if (index >= 0) list.splice(index, 1);
    if (list.length) this.subscriptions.set(config.id, list);
    else this.subscriptions.delete(config.id);
    this.onUnsubscribe?.(config);
  }

  /** Called once the engine started and the initial subscriptions were announced: start streaming. May be async. */
  start() {}

  /** Called when the engine stops (algorithm ended, `live stop`, signal) */
  stop() {}

  // ---- helpers for subclasses ------------------------------------------------------------------------------------

  /** @param {string} symbolId @param {import('../../types/live').TradeBarInput[]} bars */
  pushTradeBars(symbolId, bars, options) {
    return this.engine.pushTradeBars(symbolId, bars, options);
  }

  pushQuoteBars(symbolId, bars, options) {
    return this.engine.pushQuoteBars(symbolId, bars, options);
  }

  pushTicks(symbolId, ticks, options) {
    return this.engine.pushTicks(symbolId, ticks, options);
  }
}

/** ms since epoch of a Date | number | ISO string */
export function toMillis(time) {
  if (time instanceof Date) return time.getTime();
  if (typeof time === 'number') return time;
  const ms = Date.parse(time);
  if (Number.isNaN(ms)) throw new Error(`quantlean: invalid time ${JSON.stringify(time)}`);
  return ms;
}

/** [time, period, open, high, low, close, volume] * n */
export function packTradeBars(bars, defaultPeriodMs = 60_000) {
  const out = new Float64Array(bars.length * 7);
  let i = 0;
  for (const b of bars) {
    out[i++] = toMillis(b.time);
    out[i++] = b.period ?? defaultPeriodMs;
    out[i++] = b.open; out[i++] = b.high; out[i++] = b.low; out[i++] = b.close; out[i++] = b.volume ?? 0;
  }
  return out;
}

/** [time, period, bidO, bidH, bidL, bidC, lastBidSize, askO, askH, askL, askC, lastAskSize] * n (a missing side is all zeros) */
export function packQuoteBars(bars, defaultPeriodMs = 60_000) {
  const out = new Float64Array(bars.length * 12);
  let i = 0;
  for (const b of bars) {
    out[i++] = toMillis(b.time);
    out[i++] = b.period ?? defaultPeriodMs;
    const bid = b.bid, ask = b.ask;
    out[i++] = bid?.open ?? 0; out[i++] = bid?.high ?? 0; out[i++] = bid?.low ?? 0; out[i++] = bid?.close ?? 0; out[i++] = b.lastBidSize ?? 0;
    out[i++] = ask?.open ?? 0; out[i++] = ask?.high ?? 0; out[i++] = ask?.low ?? 0; out[i++] = ask?.close ?? 0; out[i++] = b.lastAskSize ?? 0;
  }
  return out;
}

/** [time, type, price, quantity, bidPrice, bidSize, askPrice, askSize] * n */
export function packTicks(ticks) {
  const out = new Float64Array(ticks.length * 8);
  let i = 0;
  for (const t of ticks) {
    const type = typeof t.type === 'number' ? t.type : (TICK_TYPES[t.type ?? 'trade'] ?? 0);
    out[i++] = toMillis(t.time);
    out[i++] = type;
    out[i++] = t.price ?? t.openInterest ?? 0; out[i++] = t.quantity ?? 0;
    out[i++] = t.bidPrice ?? 0; out[i++] = t.bidSize ?? 0; out[i++] = t.askPrice ?? 0; out[i++] = t.askSize ?? 0;
  }
  return out;
}

/** Resolves the provider class/instance of a loaded module */
export function pickDataProvider(moduleExports, file) {
  const candidates = [];
  if (moduleExports?.default) candidates.push(moduleExports.default);
  for (const [name, value] of Object.entries(moduleExports ?? {})) if (name !== 'default') candidates.push(value);
  for (const c of candidates) {
    if (typeof c === 'function' && typeof c.prototype?.start === 'function') return new c();
    if (c && typeof c === 'object' && typeof c.start === 'function') return c;
  }
  throw new Error(`quantlean: ${file} does not export a live data provider (a class extending LeanDataProvider, or an object with start())`);
}
