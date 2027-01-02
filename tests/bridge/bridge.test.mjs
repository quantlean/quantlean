/**
 * Bridge behaviour that the regression statistics do not cover: errors thrown by JS code, handle lifetime, marshaling.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function run(name, overrides = {}) {
  const outputDir = path.join(runsRoot, 'bridge', name);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, overrides: { 'debug-mode': false, ...overrides } });
  const packets = [];
  const log = [];
  const result = await runBacktest({
    config,
    algorithm: { entry: path.join(fixtures, `${name}.ts`) },
    onLog: (level, message) => log.push(`${level}: ${message}`),
    onPacket: (type, packet) => packets.push({ type, packet }),
  });
  return { ...result, packets, log };
}

describe('bridge', () => {
  test('handles of proxies dropped by the strategy are released between engine steps; retained proxies stay valid', async () => {
    // 5 days of SPY minute bars ≈ 1950 slices, a step every 250 of them → a collect() opportunity between steps
    const { summary, log, packets } = await run('HandleLifetimeAlgorithm', { 'backtest-step-slices': 250 });
    expect(summary.status).toBe('Completed');
    expect(summary.steps).toBeGreaterThan(5);
    expect(summary.createdProxies).toBeGreaterThan(1500);
    // without the release the registry would hold one handle per proxy ever created
    expect(summary.liveHandles).toBeLessThan(summary.createdProxies / 4);
    const end = [...log, ...packets.map((p) => JSON.stringify(p.packet))].find((l) => l.includes('slices='));
    expect(end, `steps ${summary.steps}, proxies ${summary.createdProxies}, live handles ${summary.liveHandles}`).toMatch(/slices=1\d{3} first=2013-10-07T09:31:00.000Z close=\d+/);
  });

  test('round 110: a subclass constructor keeps the declared defaults of the base constructor (decimal defaults TypeBuilder cannot store)', async () => {
    const out = path.join(runsRoot, 'bridge', 'SubclassDefaultsAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_SUBCLASS_DEFAULTS_OUT = out;
    let summary, packets;
    try {
      ({ summary, packets } = await run('SubclassDefaultsAlgorithm'));
    } finally {
      delete process.env.QC_SUBCLASS_DEFAULTS_OUT;
    }
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const lines = fs.readFileSync(out, 'utf8');
    // ArnaudLegouxMovingAverage(name, period) delegates to (name, period, 6, 0.85m): the subclass must get the same weights
    const alma = lines.match(/alma plain=(\S+) sub=(\S+) sub2=(\S+)/);
    expect(alma, lines).not.toBeNull();
    expect(alma[2]).toBe(alma[1]);
    // a JS class above the JS class (review of round 110, pinned without a change): the emitted type of the second level
    // descends from the LEAN type too, and the binder reaches the same declared defaults
    expect(alma[3], 'two levels of subclass').toBe(alma[1]);
    // MaximumDrawdownPercentPerSecurity() means 5%: with the type's zero every loss, however small, is liquidated
    expect(lines).not.toMatch(/subclass liquidates/);
    expect(lines).not.toMatch(/subclass2 liquidates/);
    expect(lines).toMatch(/risk checks [1-9]\d*/);
  }, 120_000);

  test('round 115: parking the engine between steps changes no result: after every slice, after every seventh and with the default, the same statistics, orders and log', async () => {
    // the synchronizer yields a null slice to park the algorithm manager (BacktestRuntime); the data stream, the scheduled events,
    // the consolidators, the indicators and the orders must not notice. Three parking intervals, one result.
    const runs = {};
    for (const [label, overrides] of [['every', { 'backtest-step-slices': 1 }], ['seventh', { 'backtest-step-slices': 7 }], ['default', {}]]) {
      const { summary, statistics, result, packets } = await run('StepInvarianceAlgorithm', overrides);
      expect(summary.status, label).toBe('Completed');
      const debug = packets.filter((p) => p.type === 'Debug').map((p) => String(p.packet?.Message ?? '').replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '')).filter((m) => /^(slices=|scheduled=|orders=|sma@45=)/.test(m));
      const orders = Object.values(result?.orders ?? result?.Orders ?? {}).map((o) => [o.time ?? o.Time, o.quantity ?? o.Quantity, o.price ?? o.Price, o.status ?? o.Status]);
      runs[label] = { steps: summary.steps, statistics, orders, profitLoss: result?.profitLoss ?? result?.ProfitLoss, debug };
    }
    // the parking intervals really differ
    expect(runs.every.steps).toBeGreaterThan(runs.seventh.steps);
    expect(runs.seventh.steps).toBeGreaterThan(runs.default.steps);
    expect(runs.every.debug.length, runs.every.debug.join('\n')).toBeGreaterThanOrEqual(4);
    expect(runs.every.orders.length).toBeGreaterThanOrEqual(5); // one order a day at 10:00, five days
    for (const label of ['every', 'seventh']) {
      expect(runs[label].statistics, label).toEqual(runs.default.statistics);
      expect(runs[label].orders, label).toEqual(runs.default.orders);
      expect(runs[label].profitLoss, label).toEqual(runs.default.profitLoss);
      expect(runs[label].debug, label).toEqual(runs.default.debug);
    }
  }, 240_000);

  test('round 110: handles of plain proxies the strategy drops are released; one pair per dropped JS subclass instance stays (the cross-heap cycle, a known limitation)', async () => {
    // 2 days of SPY minute bars ≈ 780 slices, a plain Delay and a TinyDelay (JS subclass) created and dropped in each
    const { summary, log, packets } = await run('SubclassLifetimeAlgorithm', { 'backtest-step-slices': 250 });
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const slices = Number([...log, ...packets.map((p) => JSON.stringify(p.packet))].join('\n').match(/slices=(\d+)/)?.[1]);
    expect(slices).toBeGreaterThan(700);
    expect(summary.createdProxies).toBeGreaterThan(2 * slices);
    // the plain indicators and the slices were released: fewer than two handles per slice remain
    expect(summary.liveHandles, `slices ${slices}, proxies ${summary.createdProxies}, live handles ${summary.liveHandles}`).toBeLessThan(1.5 * slices);
    // the subclass instances were not: the managed object pins its JS twin (JsSubclass.Binding.Js) and the twin's handle pins the
    // managed object (ObjectRegistry), a cycle across two garbage collectors that neither can see (docs/06-bridge.md, Object
    // lifetime). Measured here so that a change in either direction shows: lower this bound when the cycle is broken
    expect(summary.liveHandles).toBeGreaterThanOrEqual(slices);
  }, 120_000);

  test('round 110: Interop at its edges: an empty dynamic name, an iterator taken by hand and dropped, a lazy history broken off', async () => {
    const out = path.join(runsRoot, 'bridge', 'InteropEdgesAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_INTEROP_EDGES_OUT = out;
    let summary, packets;
    try {
      ({ summary, packets } = await run('InteropEdgesAlgorithm', { 'backtest-step-slices': 250 }));
    } finally {
      delete process.env.QC_INTEROP_EDGES_OUT;
    }
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const lines = fs.readFileSync(out, 'utf8');
    // `security[""]` is no member: nothing, not an exception out of the spelling of the name
    expect(lines).toMatch(/security\[""\]: (null|undefined)/);
    expect(lines).toContain('symbol.equals("SPY"): true');
    expect(lines).toContain('symbol.equals("spy"): true');
    // round 114: a Symbol equal to one already held by JS (by identifier and ticker) is the same proxy: === holds, a Map or a Set
    // keyed by the one finds the other (two proxies before, both comparisons false in silence)
    expect(lines).toContain('created symbol === subscribed symbol: true');
    expect(lines).toContain('Map keyed by a symbol finds an equal one: hit');
    expect(lines).toContain('Set of symbols has an equal one: true');
    expect(lines).toContain('another security is another proxy: false');
    expect(lines).toContain('constructed symbol === subscribed symbol: true');
    expect(lines).toContain('the subscribed symbol still reads after the constructor: SPY/SPY/true');
    expect(lines).toContain('created symbol === subscribed symbol after a construction: true');
    expect(lines).toContain("the security's symbol === subscribed symbol after a construction: true");
    // round 115: a bracket read keyed by a Symbol hands the indexer the Symbol. Outside the SymbolCache its string form is the
    // identifier ("XYZ R735QTJ8XC9X"), which the string indexer used to miss (undefined); by text that form now resolves too
    expect(lines).toContain('bars[symbol] outside the SymbolCache: sid-form bracket=1.5 get=1.5 byText=1.5');
    // two markets of one ticker: one string form, one cache entry; the text used to read Coinbase's bar for both
    expect(lines).toContain('bars[symbol] with two markets of one ticker: 100/200 get=100/200 count=2');
    expect(lines).toContain('bars["SPY"] by ticker text: 1 missing=null');
    // a ticker nobody subscribed is refused with the reason, as LEAN's Python path refuses it (it used to become a US equity and
    // answer with nothing)
    // the failure names the ticker alone: 3 and Resolution.Minute fit History(Symbol, int, Resolution?) and draw no hint of their own
    expect(lines).toMatch(/history by an unknown ticker: threw No overload of QCAlgorithm\.History accepts \(String, Double, Double\) \(argument 1 \('BTCUSD'\) is the ticker of no subscribed security and of no US equity the map files know: pass the Symbol that addEquity\/addCrypto\/addForex\/addFuture\/addOption\(\.\.\.\) returned, or QCSymbol\.create\('BTCUSD', SecurityType\.X, Market\.X\) for a security outside the algorithm\)\. Available:/);
    expect(lines).toContain('history by a subscribed ticker: 3');
    expect(lines).toContain("history by a symbol's string form: 3");
    // a name that is no ticker on a dictionary keyed by Symbol is a missing key: null, as documented
    expect(lines).toContain('securities by an unknown name: null');
    // a bare LINQ enumerable (MapFile.ToCsvLines) survives its first iteration: the enumerator is registered behind a holder of its
    // own, so the release at the end of a pass never frees the enumerable's handle (the second pass used to throw "Invalid or
    // released object handle", or read another object once the handle was reused)
    expect(lines).toContain('bare LINQ enumerable iterated twice: 2,2,fresh handle ok,2');
    // a hook result that is an Int32Array reaches the engine as its numbers; read as a tagged array it was an empty list of
    // resolutions and AddData refused Minute ("supported resolutions ()")
    expect(lines).toContain('addData with Int32Array supportedResolutions: TPULSE');
    // the lazy pipeline is read ahead by chunks, not materialized: a break after 100 bars serves fewer than the 780 of the window
    const served = lines.match(/history break@100 served=(\d+) full served=(\d+)/);
    expect(served, lines).not.toBeNull();
    expect(Number(served[1])).toBeGreaterThanOrEqual(100);
    expect(Number(served[1])).toBeLessThan(Number(served[2]));
    expect(Number(served[2])).toBe(780);
    // 1000 iterators taken by hand and dropped: their enumerators are disposed by the sweeps, the handles do not stay for the run
    // (141 live handles with or without them after the change; 1141 before it)
    expect(lines).toContain('abandoned iterators 1000');
    expect(summary.liveHandles, `live handles ${summary.liveHandles}`).toBeLessThan(500);
  }, 120_000);

  test('round 110: an instance of a plain JS class is data where object or a generic T is asked for: saveJson stores its fields, debug prints them', async () => {
    const out = path.join(runsRoot, 'bridge', 'ObjectStoreShapesAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_STORE_SHAPES_OUT = out;
    let summary, packets;
    try {
      ({ summary, packets } = await run('ObjectStoreShapesAlgorithm'));
    } finally {
      delete process.env.QC_STORE_SHAPES_OUT;
    }
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const lines = fs.readFileSync(out, 'utf8');
    // the shapes that worked before, pinned (an integral JS number is a double on the managed side and Newtonsoft writes 3.0)
    expect(lines).toContain('plain object: {"count":3.0,"label":"x","nested":{"ok":true}}');
    expect(lines).toContain('Map: {"count":3.0,"label":"x"}');
    expect(lines).toContain('array of numbers: [1.0,2.0,3.0]');
    expect(lines).toContain('array of strings: ["a","b"]');
    expect(lines).toContain('Date: "2013-10-07T09:31:00"');
    expect(lines).toContain('managed Symbol: {"value":"SPY","id":"SPY R735QTJ8XC9X","permtick":"SPY"}');
    // a class instance: its own fields (a private TS field is a field, a method is not), nested instances included; it used to be
    // SaveJson<Marshal.JsDuck> and fail inside Newtonsoft on the wrapper's JSObject
    expect(lines).toContain('class instance: {"count":3.0,"label":"x","nested":{"ok":true},"inner":{"depth":2.0},"secret":1.0}');
    expect(lines).toContain('class instance in a plain object: {"state":{"count":3.0,"label":"x","nested":{"ok":true},"inner":{"depth":2.0},"secret":1.0}}');
    expect(lines).toContain('debug(class instance): ok');
    const algorithmLog = fs.readFileSync(path.join(runsRoot, 'bridge', 'ObjectStoreShapesAlgorithm', 'ObjectStoreShapesAlgorithm-log.txt'), 'utf8');
    expect(algorithmLog).toContain('{"count":3,"label":"x","nested":{"ok":true},"inner":{"depth":2},"secret":1}');
  }, 120_000);

  test('round 110: the disconnect deadlines of the live message handler: initial delay while the exchange is open, the threshold before the next open while it is closed, cleared by a reconnect, fatal when reached', async () => {
    const out = path.join(runsRoot, 'bridge', 'DisconnectDeadlineAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_DEADLINE_OUT = out;
    let summary, packets;
    try {
      ({ summary, packets } = await run('DisconnectDeadlineAlgorithm'));
    } finally {
      delete process.env.QC_DEADLINE_OUT;
    }
    const lines = fs.readFileSync(out, 'utf8');
    // 21:00 New York on Monday the 7th: the next open is 09:30 on the 8th (13:30 UTC), the deadline five minutes before it
    expect(lines).toContain('closed deadline=2013-10-08T13:25:00.000Z');
    // 11:00 New York, open: fifteen minutes
    expect(lines).toContain('open deadline=2013-10-07T15:15:00.000Z');
    expect(lines).toContain('open before the deadline: runtimeError=false');
    expect(lines).toContain('open after reconnect deadline=none');
    expect(lines).toContain('open after reconnect past the old deadline: runtimeError=false');
    // the handler that never heard a reconnect ends the algorithm at its deadline with the disconnect's own message
    expect(summary.hasRuntimeError).toBe(true);
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toContain('link lost');
  }, 120_000);

  test('round 110: NaN, Infinity and numbers beyond a decimal bind to the overload that takes them instead of failing on the decimal cast', async () => {
    const out = path.join(runsRoot, 'bridge', 'NumberEdgesAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_NUMBER_EDGES_OUT = out;
    let summary, packets;
    try {
      ({ summary, packets } = await run('NumberEdgesAlgorithm'));
    } finally {
      delete process.env.QC_NUMBER_EDGES_OUT;
    }
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const lines = fs.readFileSync(out, 'utf8');
    expect(lines).toContain('debug(NaN): ok');
    expect(lines).toContain('debug(Infinity): ok');
    expect(lines).toContain('debug(1e30): ok');
    expect(lines).toContain('log(NaN): ok');
    expect(lines).toContain('log(1e30): ok');
    // Plot(string, string, double) is bound (LEAN's own SafeDecimalCast then refuses the NaN, as it does for a C# algorithm)
    expect(lines).toMatch(/plot\(NaN\): It is not possible to cast a non-finite floating-point value \(NaN\) as decimal/);
    const algorithmLog = fs.readFileSync(path.join(runsRoot, 'bridge', 'NumberEdgesAlgorithm', 'NumberEdgesAlgorithm-log.txt'), 'utf8');
    expect(algorithmLog).toContain('NaN');
    expect(algorithmLog).toContain('1E+30');
  }, 120_000);

  test('round 114 review: a Symbol constructed from JavaScript equal to one a proxy already holds is that proxy, so the sweep never releases the handle under the long-lived one', async () => {
    const out = path.join(runsRoot, 'bridge', 'SymbolInterningAlgorithm-lines.txt');
    fs.rmSync(out, { force: true });
    process.env.QC_SYMBOL_INTERNING_OUT = out;
    let summary, packets;
    try {
      // a step every 50 slices: the sweeps between the steps release the handles of the proxies dropped in initialize
      ({ summary, packets } = await run('SymbolInterningAlgorithm', { 'backtest-step-slices': 50 }));
    } finally {
      delete process.env.QC_SYMBOL_INTERNING_OUT;
    }
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '', JSON.stringify(packets.find((p) => p.type === 'RuntimeError')?.packet)).toBe('');
    expect(summary.status).toBe('Completed');
    const lines = fs.readFileSync(out, 'utf8');
    // on a runtime that interns Symbols (#56) every equal symbol is the one proxy; on an older runtime they are proxies of their
    // own handles, which is safe too: what must never happen is two proxies on one handle (the runtime error above)
    expect(lines).toMatch(/^same proxy: create=(true|false) constructed=\1 equals=true$/m);
    if (/^same proxy: create=true/m.test(lines)) expect(lines).toMatch(/^distinct proxies among 6000 equal symbols: 0$/m);
    expect(lines).toMatch(/^end steps=\d+ spy=SPY created=SPY same=(true|false)$/m);
    expect(Number(/end steps=(\d+)/.exec(lines)[1])).toBeGreaterThan(10);
  }, 180_000);

  test('a JS exception in onData ends the backtest with a runtime error carrying the JS message', async () => {
    const { summary, packets } = await run('ThrowingAlgorithm');
    expect(summary.status).toBe('RuntimeError');
    expect(summary.hasRuntimeError).toBe(true);
    const error = packets.find((p) => p.type === 'RuntimeError');
    expect(error?.packet?.Message).toContain('boom from onData');
  }, 120_000);

  test('member naming: camelCase, acronym methods, C# constant names, enums, string → Symbol, events, collections, Map/object → Dictionary', async () => {
    const { summary, packets, log } = await run('MemberNamingAlgorithm');
    const error = packets.find((p) => p.type === 'RuntimeError');
    expect(error?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    // algorithm.log() goes to the result handler's log file, not to the engine log
    const algorithmLog = fs.readFileSync(path.join(runsRoot, 'bridge', 'MemberNamingAlgorithm', 'MemberNamingAlgorithm-log.txt'), 'utf8');
    expect(algorithmLog).toMatch(/bars \d+, ema updates \d+, ema \d+\.\d+/);
  }, 120_000);

  test('DateTime kinds survive the bridge: UTC-kind dates come back as UTC, dates made in JS as wall clock', async () => {
    const { summary, packets } = await run('DateKindAlgorithm');
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const dir = path.join(runsRoot, 'bridge', 'DateKindAlgorithm');
    const log = fs.readFileSync(path.join(dir, 'DateKindAlgorithm-log.txt'), 'utf8');
    expect(log).toContain('js date kind Unspecified');
    expect(log).toContain('utcTime kind Utc');
    expect(log).toContain('time kind Unspecified');
    // a Map bound to a generic T is a Dictionary<string, object>: serialized as a JSON object
    expect(log).toMatch(/map \{"u":"2013-10-07T\d\d:\d\d:\d\dZ","t":"2013-10-07T\d\d:\d\d:\d\d"\}/);
    expect(log).toContain('callback date in Utc out ok targets 0');
    expect(log).toContain('request time kind Utc');
    expect(log).toMatch(/event 3 utc kind Utc/); // Filled
    // the order LEAN stored from the request carries the UTC time (serialized with the Z), as for a C# algorithm
    const result = JSON.parse(fs.readFileSync(path.join(dir, 'DateKindAlgorithm.json'), 'utf8'));
    const order = Object.values(result.orders)[0];
    expect(order.tag).toBe('from request');
    expect(order.time).toMatch(/^2013-10-07T\d\d:\d\d:\d\dZ$/);
    expect(order.createdTime).toMatch(/Z$/);
  }, 120_000);

  test('consolidators from user code: a LEAN consolidator, a subclass calling protected aggregateBar (ref) and onDataConsolidated, a JsConsolidator from scratch', async () => {
    const { summary, packets } = await run('CustomConsolidatorAlgorithm');
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(summary.status).toBe('Completed');
    const log = fs.readFileSync(path.join(runsRoot, 'bridge', 'CustomConsolidatorAlgorithm', 'CustomConsolidatorAlgorithm-log.txt'), 'utf8');
    const counts = Object.fromEntries([...log.matchAll(/(\w+)(\d\d:\d\d:\d\d|\d+\.\d\d:\d\d:\d\d)=(\d+)/g)].map((m) => [m[1] + m[2], Number(m[3])]));
    // 6 trading days (2013-10-04 .. 10-11): one bar per day at 15:10 from the subclass; the 2-day and hourly bars from the JS consolidator
    expect(counts).toEqual({ 'DailyTimeQuoteBarConsolidator1.00:00:00': 6, 'CustomQuoteBarConsolidator2.00:00:00': 3, 'CustomQuoteBarConsolidator01:00:00': 41, 'QuoteBarConsolidator5.00:00:00': 1 });
    expect(log).toMatch(/sma ready true samples 41 value \d+\.\d+/);
    // the rolling window keeps the default 2 bars; previous/current are the last two 2-day bars
    expect(log).toMatch(/custom window 2 handlerSawWindow true inputTypeIsQuoteBar true previous 2013-10-09T\S+ consolidated 2013-10-11T/);
    expect(log).toMatch(/orders [1-9]\d*/);
    expect(log.match(/Bar Type: /g)?.length).toBe(51); // debug messages go to the algorithm log as well
  }, 180_000);
});
