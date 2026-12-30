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
