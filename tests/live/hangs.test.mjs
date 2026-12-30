/**
 * The places where a deployment used to hang (an audit of 2026-12-30), without the engine: the brokerage plumbing and the
 * live driver on fakes. The engine-side guards (a step that never returns, the maximum runtime) are in hangs-engine.test.mjs.
 */
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { createBrokerChannel, SyncClient, markTransportDead } from '../../lib/live/sync-bridge.mjs';
import { BrokerAdapter } from '../../lib/live/broker-adapter.mjs';
import { createBrokerTransport } from '../../lib/live/transport.mjs';
import { LiveDriver } from '../../lib/live/driver.mjs';
import { runBacktestLoop } from '../../lib/engine/job.mjs';
import { sendCommand } from '../../lib/cli/commands/live.mjs';
import { spawn } from 'node:child_process';

const settle = (promise) => {
  const s = { state: 'pending' };
  promise.then(() => { s.state = 'resolved'; }, (e) => { s.state = `rejected: ${e?.message ?? e}`; });
  return s;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('a dead brokerage transport', () => {
  test('wakes a call parked in Atomics.wait at once, and every later call fails without waiting', async () => {
    const channel = createBrokerChannel();
    const worker = new Worker(`
      import { workerData } from 'node:worker_threads';
      import { serveSyncRequests } from ${JSON.stringify(new URL('../../lib/live/sync-bridge.mjs', import.meta.url).href)};
      serveSyncRequests(workerData, async () => { await new Promise((r) => setTimeout(r, 10_000)); return null; });
    `, { eval: true, workerData: channel.transport, transferList: [channel.transport.eventPort, channel.transport.syncPort] });
    try {
      const client = new SyncClient(channel.engine);
      // the owner of the transport marks it dead while the engine thread (here: a worker) is parked on a 60 s call
      const caller = new Worker(`
        import { workerData, parentPort } from 'node:worker_threads';
        import { SyncClient } from ${JSON.stringify(new URL('../../lib/live/sync-bridge.mjs', import.meta.url).href)};
        const client = new SyncClient(workerData);
        const started = Date.now();
        try { client.call('slow', null, 60_000); parentPort.postMessage({ ok: true }); }
        catch (e) { parentPort.postMessage({ error: e.message, ms: Date.now() - started }); }
      `, { eval: true, workerData: channel.engine, transferList: [channel.engine.eventPort, channel.engine.syncPort] });
      const answer = new Promise((resolve) => caller.on('message', resolve));
      await sleep(200);
      markTransportDead(channel.engine.sab);
      const m = await answer;
      expect(m.error).toMatch(/the brokerage transport is gone: 'slow'/);
      expect(m.ms).toBeLessThan(5_000);
      await caller.terminate();
      // the next call does not even post
      expect(() => client.call('getCashBalance', null, 60_000)).toThrow(/the brokerage transport is gone/);
    } finally {
      await worker.terminate();
    }
  });

  test('the adapter: a loss before ready rejects the readiness wait, a stopped adapter refuses calls, stop() resolves on the confirmation or a timeout', async () => {
    const channel = createBrokerChannel();
    const adapter = new BrokerAdapter({ endpoint: channel.engine });
    const ready = settle(adapter.ready);
    adapter.lost('the brokerage thread exited with code 13');
    await sleep(10);
    expect(ready.state).toMatch(/^rejected: the brokerage transport is gone: the brokerage thread exited with code 13/);
    expect(() => adapter.invoke('getCashBalance', null)).toThrow(/the brokerage transport is gone: 'getCashBalance'/);
    const stopped = settle(adapter.stop({ timeoutMs: 200 }));
    await sleep(20);
    expect(stopped.state).toBe('resolved'); // lost() counts as the confirmation

    const fresh = new BrokerAdapter({ endpoint: createBrokerChannel().engine });
    fresh.driver = null;
    const waiting = settle(fresh.stop({ timeoutMs: 150 }));
    await sleep(50);
    expect(waiting.state).toBe('pending');
    await sleep(200);
    expect(waiting.state).toBe('resolved'); // nobody answered: the timeout lets the job end
    const confirmed = new BrokerAdapter({ endpoint: createBrokerChannel().engine });
    const c = settle(confirmed.stop({ timeoutMs: 5_000 }));
    confirmed.onMessage({ t: 'stopped' });
    await sleep(10);
    expect(c.state).toBe('resolved');
  });
});

describe('the adapter timeouts', () => {
  test('order calls get the short order timeout, history its own, the rest the sync timeout', () => {
    const adapter = new BrokerAdapter({ endpoint: createBrokerChannel().engine, syncTimeoutMs: 60_000, historyTimeoutMs: 300_000, orderTimeoutMs: 10_000 });
    expect(adapter.timeoutFor('cancelOrder')).toBe(10_000);
    expect(adapter.timeoutFor('updateOrder')).toBe(10_000);
    expect(adapter.timeoutFor('getOrder')).toBe(10_000);
    expect(adapter.timeoutFor('getOrders')).toBe(60_000); // one call for a whole list
    expect(adapter.timeoutFor('getHistory')).toBe(300_000);
    expect(adapter.timeoutFor('getCashBalance')).toBe(60_000);
  });
});

describe('a brokerage that cannot become ready', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-hangs-'));
  const write = (name, source) => { const file = path.join(dir, name); fs.writeFileSync(file, source); return file; };
  const run = async (file) => {
    let lost = null;
    let adapter = null;
    const logs = [];
    // wired as the engine job wires it (lib/engine/job.mjs): the loss of the thread reaches the adapter
    const transport = createBrokerTransport({ file, settings: {}, projectDir: dir, workspaceDir: dir, config: {}, onLog: (l, m) => logs.push(`${l}: ${m}`), onLost: (m) => { lost = m; adapter?.lost(m); } });
    adapter = new BrokerAdapter({ endpoint: transport.engineEndpoint });
    const ready = settle(adapter.ready);
    const transportReady = settle(transport.ready);
    try {
      for (let i = 0; i < 50 && ready.state === 'pending'; i++) await sleep(100);
      return { ready: ready.state, transportReady: transportReady.state, lost, logs };
    } finally {
      await transport.terminate();
    }
  };

  test('an initialize() that never settles: the thread ends (an unsettled top-level await) and the readiness wait fails with it', async () => {
    const r = await run(write('hang.brokerage.mjs', `import { LeanBrokerage } from 'quantlean/live';\nexport class Hang extends LeanBrokerage { async initialize() { await new Promise(() => {}); } }\n`));
    expect(r.ready).toMatch(/^rejected: the brokerage transport is gone: the brokerage thread exited with code 13/);
    expect(r.lost).toMatch(/exited with code 13/);
  }, 15_000);

  test('an exception thrown from a timer during initialize(): fatal with the message, not a silent death', async () => {
    const r = await run(write('timer.brokerage.mjs', `import { LeanBrokerage } from 'quantlean/live';\nexport class Timer extends LeanBrokerage { async initialize() { setTimeout(() => { throw new Error('socket error without a handler'); }, 50); await new Promise((r) => setTimeout(r, 2_000)); } }\n`));
    expect(r.ready).toMatch(/^rejected: brokerage transport: uncaught exception: socket error without a handler/);
    expect(r.transportReady).toMatch(/^rejected: brokerage transport: uncaught exception/);
  }, 15_000);

  test('a module that cannot be imported: fatal with the loader error', async () => {
    const r = await run(write('bad.brokerage.mjs', `import 'this-module-does-not-exist';\nexport class Bad {}\n`));
    expect(r.ready).toMatch(/^rejected: .*this-module-does-not-exist/);
  }, 15_000);
});

describe('the live driver on a fake engine', () => {
  const fakeEngine = () => {
    const calls = [];
    let stopped = false;
    let steps = 0;
    const state = { finished: false, hasRuntimeError: false, error: null, deferred: false };
    const exports = {
      LiveStart: () => { calls.push('start'); return JSON.stringify({ finished: false, steps: 0, status: 'Running' }); },
      LiveStep: () => { calls.push('step'); steps++; return JSON.stringify({ ...state, finished: state.finished || stopped, steps, status: 'Running' }); },
      LiveStop: () => { calls.push('stop'); stopped = true; return JSON.stringify({ ...state, finished: true, steps, status: 'Stopped' }); },
      LiveSetTime: () => {}, LiveUseRealTime: () => {}, LiveCommand: () => {},
    };
    return { exports, calls, state, get steps() { return steps; } };
  };
  const makeDriver = (engine, provider, config = {}) => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-driver-'));
    const driver = new LiveDriver({ exports: engine.exports, bridge: null, config: { 'live-step-interval': 30, ...config }, outputDir, log: () => {}, onPacket: () => {} });
    driver.provider = { clock: 'real', subscriptions: new Map(), initialize() {}, subscribe() {}, unsubscribe() {}, start() {}, stop() {}, ...provider };
    return driver;
  };

  test("start() settles when the algorithm stops although the provider's start() never does", async () => {
    const engine = fakeEngine();
    let providerStopped = false;
    const driver = makeDriver(engine, { start: () => new Promise(() => {}), stop: () => { providerStopped = true; } });
    const started = settle(driver.start());
    await sleep(100);
    driver.requestStop('test');
    await sleep(50);
    expect(driver.finished).toBe(true);
    expect(providerStopped).toBe(true);
    expect(started.state).toBe('resolved');
  });

  test('a stop requested before start() ends the deployment without starting the engine', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, {});
    driver.requestStop('SIGINT');
    const result = await driver.start();
    expect(result.status).toBe('Stopped');
    expect(engine.calls).toEqual([]);
  });

  test('a step asked from inside a step runs right after it, so data pushed from a subscribe callback reaches the algorithm', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, { clock: 'manual' });
    driver.start();
    await sleep(10);
    let nested = 0;
    const original = engine.exports.LiveStep;
    engine.exports.LiveStep = () => { if (nested++ === 0) driver.step('nested'); return original(); };
    const before = engine.steps;
    driver.step('outer');
    expect(engine.steps - before).toBe(2);
    driver.requestStop('done');
  });

  test('an engine stuck in a runtime error is stopped after ten steps and ended after twenty', async () => {
    const engine = fakeEngine();
    engine.state.hasRuntimeError = true; engine.state.error = 'The maximum number of attempts for brokerage cash sync has been reached.';
    const stopCalls = () => engine.calls.filter((c) => c === 'stop').length;
    const driver = makeDriver(engine, {});
    // the fake keeps reporting the error without ending even after LiveStop
    engine.exports.LiveStop = () => { engine.calls.push('stop'); return JSON.stringify({ ...engine.state, finished: false, status: 'Running' }); };
    const started = settle(driver.start());
    for (let i = 0; i < 25 && !driver.finished; i++) driver.step('timer');
    expect(stopCalls()).toBe(1);
    expect(driver.finished).toBe(true);
    await sleep(10);
    expect(started.state).toBe('resolved');
  });

  test('a deferred engine continuation is stepped again on the next macrotask, never synchronously (no stack overflow)', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, { clock: 'manual' }, { 'live-step-interval': 10_000 }); // no timer steps during the test
    driver.start();
    await sleep(10);
    // the real runtime keeps reporting `deferred` until the event loop has run the continuation: the fake clears it only
    // from a macrotask of its own
    engine.state.deferred = true;
    setImmediate(() => { engine.state.deferred = false; });
    const before = engine.steps;
    expect(() => driver.step('data')).not.toThrow();
    expect(engine.steps - before).toBe(1); // nothing more in this macrotask
    await sleep(20);
    expect(engine.steps - before).toBe(2); // one more step once the continuation had its turn
    driver.requestStop('done');
  });

  test('a provider that asks for a step from every step does not recurse: one synchronous re-step, then the event loop', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, { clock: 'manual' });
    driver.start();
    await sleep(10);
    const original = engine.exports.LiveStep;
    let asked = 0;
    engine.exports.LiveStep = () => { if (asked++ < 10_000) driver.step('nested'); return original(); };
    const before = engine.steps;
    expect(() => driver.step('outer')).not.toThrow();
    expect(engine.steps - before).toBe(2);
    await sleep(50);
    expect(engine.steps - before).toBeGreaterThan(2);
    driver.requestStop('done');
  });

  test('a stop requested while the provider initializes ends the deployment without starting the engine', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, { initialize: () => sleep(100) });
    const started = driver.start();
    await sleep(20);
    driver.requestStop('SIGINT');
    const result = await started;
    expect(result.status).toBe('Stopped');
    expect(engine.calls).toEqual([]);
  });

  test('a command result is written whole: a reader never sees a partial file', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, {});
    driver.onPacket('CommandResult', JSON.stringify({ id: 'abc', result: { Success: true } }));
    expect(JSON.parse(fs.readFileSync(path.join(driver.outputDir, 'result-abc.json'), 'utf8'))).toEqual({ Success: true });
    expect(fs.existsSync(path.join(driver.outputDir, 'result-abc.json.tmp'))).toBe(false);
  });
});

describe('round 104: the brokerage events wait for the step', () => {
  const fakeDriver = () => {
    const calls = [];
    const driver = {
      finished: false, stepsScheduled: 0,
      exports: { BrokerEvent: (kind, json) => calls.push([kind, JSON.parse(json)]) },
      log: () => {}, scheduleStep: () => { driver.stepsScheduled++; },
    };
    return { driver, calls };
  };

  test('an event is not applied in the message callback: the adapter queues it and asks for a step, flushEvents applies it', () => {
    const { driver, calls } = fakeDriver();
    const adapter = new BrokerAdapter({ endpoint: createBrokerChannel().engine });
    adapter.attach(driver);
    adapter.onMessage({ t: 'event', kind: 'orderEvent', payload: { orderId: 1, status: 'Filled' } });
    adapter.onMessage({ t: 'event', kind: 'accountChanged', payload: { currency: 'USD', cashBalance: 5 } });
    expect(calls).toEqual([]);
    expect(driver.stepsScheduled).toBe(2);
    expect(adapter.flushEvents()).toBe(2);
    expect(calls.map(([k]) => k)).toEqual(['orderEvent', 'accountChanged']);
    expect(adapter.flushEvents()).toBe(0);
  });

  test('the lost transport reaches the engine the same way, as an Error message applied at the next step', () => {
    const { driver, calls } = fakeDriver();
    const adapter = new BrokerAdapter({ endpoint: createBrokerChannel().engine });
    adapter.attach(driver);
    adapter.lost('the brokerage thread exited with code 1');
    expect(calls).toEqual([]);
    expect(driver.stepsScheduled).toBe(1);
    adapter.flushEvents();
    expect(calls[0][0]).toBe('message');
    expect(calls[0][1].type).toBe('Error');
    expect(calls[0][1].text).toMatch(/exited with code 1/);
  });

  test('the live driver flushes the events at the start of every step and before a stop', async () => {
    const engine = (() => {
      const order = [];
      let steps = 0;
      return {
        order,
        exports: {
          LiveStart: () => JSON.stringify({ finished: false, steps: 0, status: 'Running' }),
          LiveStep: () => { order.push('step'); steps++; return JSON.stringify({ finished: false, steps, status: 'Running' }); },
          LiveStop: () => { order.push('stop'); return JSON.stringify({ finished: true, steps, status: 'Stopped' }); },
          BrokerEvent: (kind) => order.push(`event:${kind}`),
          LiveSetTime: () => {}, LiveCommand: () => {},
        },
      };
    })();
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-driver-'));
    const driver = new LiveDriver({ exports: engine.exports, bridge: null, config: { 'live-step-interval': 10_000 }, outputDir, log: () => {}, onPacket: () => {} });
    const adapter = new BrokerAdapter({ endpoint: createBrokerChannel().engine });
    driver.useBrokerage(adapter);
    driver.provider = { clock: 'real', subscriptions: new Map(), initialize() {}, subscribe() {}, unsubscribe() {}, start() {}, stop() {} };
    driver.start();
    await sleep(10);
    adapter.onMessage({ t: 'event', kind: 'orderEvent', payload: { orderId: 1, status: 'Filled' } });
    await sleep(20); // the scheduled step
    expect(engine.order).toEqual(['event:orderEvent', 'step']);
    adapter.onMessage({ t: 'event', kind: 'orderEvent', payload: { orderId: 2, status: 'Filled' } });
    driver.requestStop('test'); // before the scheduled step runs: the stop flushes first
    expect(engine.order.slice(2)).toEqual(['event:orderEvent', 'stop']);
  });
});

describe('round 104: the transport thread marks itself dead', () => {
  test('a thread that dies while the engine thread is parked on it wakes the call, with no owner able to write the marker', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-hangs-'));
    const file = path.join(dir, 'dying.brokerage.mjs');
    // getCashBalance never settles; a timer kills the thread while the call is parked
    fs.writeFileSync(file, `import { LeanBrokerage } from 'quantlean/live';\nexport class Dying extends LeanBrokerage { async getCashBalance() { setTimeout(() => { throw new Error('socket closed'); }, 200); await new Promise(() => {}); } }\n`);
    // the owner of the transport is this very thread, which is about to park: its 'exit' handler cannot run meanwhile (the
    // process host of --debug inspector is in this position)
    const transport = createBrokerTransport({ file, settings: {}, projectDir: dir, workspaceDir: dir, config: {}, onLog: () => {}, onLost: () => {} });
    try {
      await transport.ready;
      const client = new SyncClient(transport.engineEndpoint);
      const started = Date.now();
      expect(() => client.call('getCashBalance', null, 20_000)).toThrow(/the brokerage transport is gone: 'getCashBalance'/);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      await transport.terminate();
    }
  }, 30_000);
});

describe('round 104: the backtest loop and a continuation that never runs', () => {
  test('a deferred state without a time slice ends the backtest with a message after the bound, instead of spinning', async () => {
    let steps = 0;
    const exports = { BacktestStep: () => { steps++; return JSON.stringify({ finished: false, deferred: true, slices: 10 }); } };
    const started = Date.now();
    await expect(runBacktestLoop({ exports, bridge: null, sweepLog: null, state: { finished: false, deferred: false, slices: 10 }, deferredTimeoutMs: 300 }))
      .rejects.toThrow(/the engine loop has been deferred for \d+ s without a time slice/);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(steps).toBeGreaterThan(1);
  });

  test('a deferred state that resolves goes on; slices moving reset the bound', async () => {
    let n = 0;
    const exports = { BacktestStep: () => { n++; return JSON.stringify({ finished: n >= 6, deferred: n % 2 === 1, slices: n }); } };
    const state = await runBacktestLoop({ exports, bridge: null, sweepLog: null, state: { finished: false, slices: 0 }, deferredTimeoutMs: 300 });
    expect(state.finished).toBe(true);
    expect(n).toBe(6);
  });
});

describe('round 105: the driver', () => {
  const fakeEngine = () => {
    const calls = [];
    const commands = [];
    let stopped = false;
    let steps = 0;
    const state = { finished: false, hasRuntimeError: false, error: null, deferred: false };
    const exports = {
      LiveStart: () => { calls.push('start'); return JSON.stringify({ finished: false, steps: 0, status: 'Running' }); },
      LiveStep: () => { calls.push('step'); steps++; return JSON.stringify({ ...state, finished: state.finished || stopped, steps, status: 'Running' }); },
      LiveStop: () => { calls.push('stop'); stopped = true; return JSON.stringify({ ...state, finished: true, steps, status: 'Stopped' }); },
      LiveSetTime: () => {}, LiveUseRealTime: () => {}, LiveCommand: (json) => { commands.push(json); },
    };
    return { exports, calls, commands, state };
  };
  const makeDriver = (engine, provider, config = {}) => {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-driver-'));
    const driver = new LiveDriver({ exports: engine.exports, bridge: null, config: { 'live-step-interval': 30, ...config }, outputDir, log: () => {}, onPacket: () => {} });
    driver.provider = { clock: 'real', subscriptions: new Map(), initialize() {}, subscribe() {}, unsubscribe() {}, start() {}, stop() {}, ...provider };
    return driver;
  };

  test('a provider whose initialize() never settles ends the deployment with a message after live-data-provider-ready-timeout, the engine never started', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, { initialize: () => new Promise(() => {}) }, { 'live-data-provider-ready-timeout': 1000 });
    const started = Date.now();
    await expect(driver.start()).rejects.toThrow(/did not finish initialize\(\) within 1 s \(live-data-provider-ready-timeout\)/);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(engine.calls).toEqual([]);
  });

  test('a command file without an id gets the id of its file; a file that is not JSON is answered without the engine', async () => {
    const engine = fakeEngine();
    const driver = makeDriver(engine, {});
    driver.start();
    await sleep(10);
    fs.writeFileSync(path.join(driver.outputDir, 'command-abc.json'), JSON.stringify({ $type: 'QuantConnect.Commands.QuitCommand, QuantConnect.Common' }));
    fs.writeFileSync(path.join(driver.outputDir, 'command-def.json'), 'not json at all');
    fs.writeFileSync(path.join(driver.outputDir, 'command-ghi.json'), JSON.stringify({ Id: 'own-id', action: 'status' }));
    driver.pollCommands();
    expect(engine.commands.map((c) => JSON.parse(c).Id)).toEqual(['abc', 'own-id']);
    const result = JSON.parse(fs.readFileSync(path.join(driver.outputDir, 'result-def.json'), 'utf8'));
    expect(result.Success).toBe(false);
    expect(result.Error).toMatch(/the command file is not JSON/);
    expect(fs.existsSync(path.join(driver.outputDir, 'command-def.json'))).toBe(false);
    driver.requestStop('done');
  });
});

describe('round 105: the kill switch policy counts from the connection', () => {
  test('the adapter reports the connect() the engine made, and only that', async () => {
    const channel = createBrokerChannel();
    const worker = new Worker(`
      import { workerData } from 'node:worker_threads';
      import { serveSyncRequests } from ${JSON.stringify(new URL('../../lib/live/sync-bridge.mjs', import.meta.url).href)};
      serveSyncRequests(workerData, async (method) => method === 'connect' ? { connected: true } : method === 'info' ? { brokerageName: 'x' } : []);
    `, { eval: true, workerData: channel.transport, transferList: [channel.transport.eventPort, channel.transport.syncPort] });
    try {
      const adapter = new BrokerAdapter({ endpoint: channel.engine });
      let connected = 0;
      adapter.onConnected = () => connected++;
      adapter.invoke('info', null);
      adapter.invoke('getCashBalance', null);
      expect(connected).toBe(0);
      adapter.invoke('connect', null);
      expect(connected).toBe(1);
    } finally { await worker.terminate(); }
  });
});

describe('round 105: a live command against a deployment that ends', () => {
  test('sendCommand says that the deployment ended instead of waiting out its minute', async () => {
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-cmd-'));
    const runDir = path.join(projectDir, 'live', '2026-01-01_00-00-00');
    fs.mkdirSync(runDir, { recursive: true });
    // a "deployment" that lives 400 ms and never reads its command files
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 400)'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(runDir, 'pid'), String(child.pid));
    const started = Date.now();
    await expect(sendCommand({ dir: projectDir, name: 'cmd' }, { $type: 'QuantConnect.Commands.QuitCommand, QuantConnect.Common' }, { timeoutMs: 20_000 }))
      .rejects.toThrow(/ended before answering command/);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});
