/**
 * The engine-side guards against hangs (an audit of 2026-12-30): a step that never returns and a maximum runtime end the
 * job with a message from the host's watchdog; a brokerage that never becomes ready or blocks the engine in connect() ends
 * the deployment naming the cause. The parts that need no engine are in hangs.test.mjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'hang-project');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const runsRoot = path.join(repoRoot, 'tests', '.runs', 'live');

async function run({ name, job = 'backtest', parameters = {}, overrides = {}, live, timeoutMs = 0, onStarted }) {
  const outputDir = path.join(runsRoot, `hang-${name}`);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'HangLive', parameters,
    overrides: { ...(job === 'live' ? LIVE_ENGINE_DEFAULTS : {}), ...overrides },
  });
  const logs = [];
  const debug = [];
  const started = Date.now();
  try {
    const result = await runEngineJob({
      config, job, timeoutMs,
      algorithm: { entry: path.join(fixture, 'main.ts'), className: 'HangLive', projectDir: fixture },
      live, onStarted,
      onLog: (level, message) => logs.push(`${level}: ${message}`),
      onPacket: (type, p) => { if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '')); },
    });
    return { result, error: null, logs, debug, seconds: (Date.now() - started) / 1000 };
  } catch (error) {
    return { result: null, error, logs, debug, seconds: (Date.now() - started) / 1000 };
  }
}

describe('the host watchdog', () => {
  test('a backtest whose onData never returns ends with a message after the step limit (algorithm-manager-time-loop-maximum)', async () => {
    const r = await run({ name: 'loop', parameters: { mode: 'loop' }, overrides: { 'algorithm-manager-time-loop-maximum': 0.05 } });
    // the loop starts at the third bar, which the first call (BacktestStart: initialize, warm-up, the first slices) already runs
    expect(r.error?.message, r.logs.join('\n')).toMatch(/the engine did not return to its event loop for \d+ minutes: (inside a step of the algorithm|blocked in the first step of the algorithm \(BacktestStart)/);
    expect(r.error.message).toMatch(/algorithm-manager-time-loop-maximum \(0\.05 minutes\)/);
    // the Debug line written before the loop never leaves the engine: the result handler flushes at the end of the step
    expect(r.seconds).toBeLessThan(60);
  }, 120_000);

  test('maximum-runtime (minutes) bounds the whole job', async () => {
    const r = await run({ name: 'runtime', overrides: { 'maximum-runtime': 0.02 } });
    expect(r.error?.message).toMatch(/ran longer than its maximum runtime \(0\.02 minutes\)/);
    expect(r.seconds).toBeLessThan(30);
  }, 60_000);

  test('a normal backtest is not touched by either limit', async () => {
    const r = await run({ name: 'normal', overrides: { 'algorithm-manager-time-loop-maximum': 0.5, 'maximum-runtime': 5 } });
    expect(r.error, r.logs.slice(-5).join('\n')).toBeNull();
    expect(r.result.status).toBe('Completed');
    expect(r.debug.find((l) => /^end bars=/.test(l))).toMatch(/^end bars=\d{3}$/);
  }, 120_000);
});

describe('a brokerage that holds the deployment', () => {
  const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-hang-brokerages-')); // outside the checkout: nothing to commit
  const brokerage = (name, body) => {
    const file = path.join(modules, `${name}.brokerage.ts`);
    fs.writeFileSync(file, `import { LeanBrokerage } from 'quantlean/live';\nexport class ${name[0].toUpperCase()}${name.slice(1)} extends LeanBrokerage {\n  static brokerageName = '${name}';\n${body}\n}\n`);
    return file;
  };
  const liveOverrides = { 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage-name': 'Hang', 'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler', 'live-step-interval': 100 };

  test('an initialize() that never settles: the deployment ends before the engine starts, naming the transport', async () => {
    const file = brokerage('never', '  async initialize(): Promise<void> { await new Promise(() => {}); }');
    const r = await run({ name: 'never-ready', job: 'live', overrides: { ...liveOverrides, 'js-brokerage': file, 'live-brokerage-ready-timeout': 5000 }, live: { brokerage: { file, settings: {} } } });
    expect(r.error?.message, r.logs.join('\n')).toMatch(/the brokerage transport failed before the engine started|the brokerage did not become ready within 5 s|the brokerage transport is gone/);
    expect(r.seconds).toBeLessThan(60);
  }, 120_000);

  test('a connect() that never answers: the watchdog names the blocking call, the control handle shows it, the kill switch is not run (the engine never connected)', async () => {
    const file = brokerage('stuck', '  async initialize(): Promise<void> {}\n  async connect(): Promise<void> { await new Promise(() => {}); }\n  isConnected(): boolean { return false; }');
    // round 105: the host's control handle reports the call the engine is parked in, which `live deploy` consults before an abort
    const blockedIn = new Set();
    let watch = null;
    const r = await run({
      name: 'stuck-connect', job: 'live', overrides: { ...liveOverrides, 'js-brokerage': file, 'algorithm-manager-time-loop-maximum': 0.05, 'live-brokerage-sync-timeout': 120_000 }, live: { brokerage: { file, settings: {} } },
      onStarted: (control) => { watch = setInterval(() => { const b = control.blocked?.(); if (b) blockedIn.add(b.what); }, 100); },
    });
    if (watch) clearInterval(watch);
    expect(r.error?.message, r.logs.join('\n')).toMatch(/did not return to its event loop .*blocked in brokerage\.connect since/);
    expect([...blockedIn].some((w) => /brokerage\.connect/.test(w)), [...blockedIn].join(' | ')).toBe(true);
    // a brokerage the engine never managed to connect to has nothing of this deployment at the venue: no kill switch
    expect(r.logs.join('\n')).not.toMatch(/running the kill switch/);
    expect(r.logs.join('\n')).toMatch(/the job ended before the engine connected to the brokerage, the kill switch is not run/);
    expect(r.seconds).toBeLessThan(60);
  }, 120_000);
});

describe('round 106: the watchdog before the first step, and the order of the engine kill and the kill switch', () => {
  test('a strategy module whose top level never returns ends the job after algorithm-creation-timeout, before any step: the loading window of the watchdog', async () => {
    // the module reads the variable at load time; the engine worker inherits the environment of this process
    process.env.QUANTLEAN_TEST_HANG_AT_LOAD = '1';
    let r;
    try {
      // the loading window is LEAN's limit for the creation of the algorithm (seconds), not the step limit (round 109): a
      // generous step limit here shows which of the two ended the job
      r = await run({ name: 'load-loop', overrides: { 'algorithm-creation-timeout': 3, 'algorithm-manager-time-loop-maximum': 20 } });
    } finally {
      delete process.env.QUANTLEAN_TEST_HANG_AT_LOAD;
    }
    expect(r.error?.message, r.logs.join('\n')).toMatch(/the engine did not reach the algorithm's first step for \d+ seconds: loading the runtime and the modules of the strategy/);
    expect(r.error.message).toMatch(/algorithm-creation-timeout \(3 seconds\)/);
    expect(r.debug).toEqual([]); // initialize() never ran
    expect(r.seconds).toBeLessThan(60);
  }, 120_000);

  test('a first step that never returns after the brokerage connected: the engine host is terminated first, the kill switch runs after it', async () => {
    const modules = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-hang-order-'));
    const file = path.join(modules, 'orderly.brokerage.ts');
    fs.writeFileSync(file, [
      "import { LeanBrokerage } from 'quantlean/live';",
      'export class Orderly extends LeanBrokerage {',
      "  static brokerageName = 'orderly';",
      '  private connected = false;',
      '  async connect(): Promise<void> { this.connected = true; }',
      '  isConnected(): boolean { return this.connected; }',
      "  async killSwitch(): Promise<void> { this.transport?.log('Trace', 'orderly: kill switch ran'); }",
      '}',
      '',
    ].join('\n'));
    const liveOverrides = { 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage-name': 'orderly', 'js-brokerage': file, 'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler', 'live-step-interval': 100, 'algorithm-manager-time-loop-maximum': 0.05 };
    const r = await run({ name: 'kill-order', job: 'live', parameters: { mode: 'loop-initialize' }, overrides: liveOverrides, live: { brokerage: { file, settings: {} } } });
    const text = r.logs.join('\n');
    expect(r.error?.message, text).toMatch(/the engine did not return to its event loop .*blocked in the first step of the algorithm \(LiveStart/);
    const terminated = r.logs.findIndex((l) => /the engine host is terminated before the kill switch runs/.test(l));
    const killSwitch = r.logs.findIndex((l) => /running the kill switch/.test(l));
    const ran = r.logs.findIndex((l) => /orderly: kill switch ran/.test(l));
    expect(terminated, text).toBeGreaterThanOrEqual(0);
    expect(killSwitch, text).toBeGreaterThan(terminated);
    expect(ran, text).toBeGreaterThan(killSwitch);
    expect(r.seconds).toBeLessThan(90);
  }, 180_000);
});

describe('round 108: the live synchronizer after a time pulse', () => {
  // LEAN's subscription synchronizer yields a time pulse right before a universe selection, and the live synchronizer does
  // not park after one, so that the selection's slice comes out with the same time; that slice was only emitted when it
  // carried data or changes, or when the frontier had moved a full second since the last emission. A ScheduledUniverse (and
  // every universe LEAN delivers through its custom data exchange: coarse, ETF constituents, option chains) is pumped by the
  // host after the loop has run, so its tick is consumed by the next step; when that step comes at the same manual time (the
  // driver's own timer during a replay, a command, a provider stepping after every push) and the selection changes nothing,
  // the slice was dropped, the synchronizer never yielded null and LiveStep() spun until the watchdog ended the deployment
  // as "an endless loop inside a step of the algorithm", twenty minutes later by default.
  const pulseFixture = path.join(testsRoot, 'fixtures', 'pulse-project');
  const runPulse = async (name, overrides = {}) => {
    const outputDir = path.join(runsRoot, `pulse-${name}`);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'PulseLive', parameters: {},
      // the watchdog ends a step that never returns in seconds, not minutes, so a regression fails fast; no timer steps
      overrides: { ...LIVE_ENGINE_DEFAULTS, 'algorithm-manager-time-loop-maximum': 0.1, 'live-step-interval': 10_000, ...overrides },
    });
    const logs = [];
    const debug = [];
    const started = Date.now();
    try {
      const result = await runEngineJob({
        config, job: 'live', timeoutMs: 120_000,
        algorithm: { entry: path.join(pulseFixture, 'main.ts'), className: 'PulseLive', projectDir: pulseFixture },
        live: { dataProvider: 'twice' },
        onLog: (level, message) => logs.push(`${level}: ${message}`),
        onPacket: (type, p) => { if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '')); },
      });
      return { result, error: null, logs, debug, seconds: (Date.now() - started) / 1000 };
    } catch (error) {
      return { result: null, error, logs, debug, seconds: (Date.now() - started) / 1000 };
    }
  };

  test('a second step at one manual time, right after a scheduled universe tick was pumped, returns like any other step', async () => {
    const r = await runPulse('twice');
    const text = [...r.debug, ...r.logs].join('\n');
    expect(r.error, text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, text.slice(-3000)).toBe(false);
    expect(r.logs.join('\n')).toMatch(/twice: stepping again at 2013-10-08T14:00:00\.000Z/);
    expect(r.logs.join('\n')).toMatch(/twice: the second step returned/);
    // the first day's selection runs on the step after the tick was pumped (10:01), the second day's on the repeated 10:00 step
    expect(r.debug.filter((l) => /^Selection /.test(l)), text).toEqual(['Selection 1 2013-10-07T14:01:00.000Z', 'Selection 2 2013-10-08T14:00:00.000Z']);
    // 35 bars a day, and the fill forward bar LEAN's live enumerator carries into the second day's open
    expect(r.debug.find((l) => /^End /.test(l))).toBe('End bars=71 selections=2');
    expect(r.seconds).toBeLessThan(60);
  }, 180_000);
});

describe('round 108: a JavaScript brokerage on a manual clock', () => {
  // The cash sync and the reconciliation are requests answered by events of the transport thread (round 100), and the age of
  // an unanswered request was measured by the engine clock. On a manual clock (a replay, a provider stepping the engine from
  // its own loop) the engine clock moves a minute per step while the event loop does not turn, so the answer, a few wall
  // clock milliseconds old, could not be read yet and every step past the first minute counted as an unanswered attempt:
  // five steps, and the transaction handler ended the deployment with "The maximum number of attempts for brokerage cash
  // sync has been reached". The request's age is the transport's latency and is measured by the wall clock now.
  const pulseFixture = path.join(testsRoot, 'fixtures', 'pulse-project');
  const chaosBrokerage = path.join(testsRoot, 'fixtures', 'chaos-project', 'modules', 'chaos.brokerage.ts');

  test('the cash sync requested at the first step is answered when the provider yields, not counted as five failed attempts meanwhile', async () => {
    const outputDir = path.join(runsRoot, 'pulse-cash-sync');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'PulseLive', parameters: {},
      overrides: {
        ...LIVE_ENGINE_DEFAULTS, 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage': chaosBrokerage, 'js-brokerage-name': 'Chaos Exchange',
        'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler',
        // the sync is due at once: from midnight New York, and not yet done today
        'live-brokerage-cash-sync-time': '00:00', 'live-brokerage-cash-synced-at-start': false,
        'algorithm-manager-time-loop-maximum': 0.5, 'live-step-interval': 10_000,
      },
    });
    const saved = { QC_CHAOS_SCENARIO: process.env.QC_CHAOS_SCENARIO, QC_CHAOS_DURATION_MS: process.env.QC_CHAOS_DURATION_MS };
    delete process.env.QC_CHAOS_SCENARIO;
    process.env.QC_CHAOS_DURATION_MS = '0'; // the manual-clock provider ends the deployment, not the exchange's timer
    const logs = [];
    const debug = [];
    let result = null;
    let error = null;
    try {
      result = await runEngineJob({
        config, job: 'live', timeoutMs: 120_000,
        algorithm: { entry: path.join(pulseFixture, 'main.ts'), className: 'PulseLive', projectDir: pulseFixture },
        live: { dataProvider: 'twice', brokerage: { file: chaosBrokerage, settings: { 'chaos-latency-ms': '5' } } },
        onLog: (level, message) => logs.push(`${level}: ${message}`),
        onPacket: (type, p) => { if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '')); },
      });
    } catch (e) {
      error = e;
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    const text = [...debug, ...logs].join('\n');
    expect(error, text.slice(-3000)).toBeNull();
    expect(result.hasRuntimeError, text.slice(-3000)).toBe(false);
    expect(text).not.toMatch(/maximum number of attempts for brokerage cash sync/);
    expect(text).not.toMatch(/no answer to the cash balance request/);
    expect(text).toMatch(/PerformCashSync\(\): cash balance requested/);
    expect(text).toMatch(/PerformCashSync\(\): cash balance applied/);
    expect(debug.find((l) => /^End /.test(l))).toBe('End bars=71 selections=2');
  }, 180_000);
});
