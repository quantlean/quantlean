/**
 * Chaos in the live loop (block 7 of the bug hunt): a JavaScript brokerage that misbehaves on purpose
 * (tests/live/fixtures/chaos-project). What the engine must do with partial fills, duplicate reports, rejections of every
 * kind, reports out of order, a fill after a cancel, fills for unknown orders, flapping and dropped connections, a
 * reconciliation that fails, a brokerage thread that crashes, and an exchange that goes silent.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'chaos-project');
const brokerageFile = path.join(fixture, 'modules', 'chaos.brokerage.ts');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const runsRoot = path.join(repoRoot, 'tests', '.runs', 'live');

const STEP_MS = 100;

async function runChaos({ chaos = 'plain', scenario = '', durationMs = 5000, overrides = {}, timeoutMs = 3 * 60 * 1000 }) {
  const outputDir = path.join(runsRoot, `chaos-${chaos}-${scenario.replace(/[^a-z0-9]+/gi, '_') || 'none'}`);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'ChaosLive', parameters: { chaos },
    overrides: {
      ...LIVE_ENGINE_DEFAULTS,
      'live-mode-brokerage': 'JsBrokerage',
      'js-brokerage': brokerageFile,
      'js-brokerage-name': 'Chaos Exchange',
      'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler',
      'live-step-interval': STEP_MS,
      ...overrides,
    },
  });
  const debug = [];
  const logs = [];
  const saved = { QC_CHAOS_SCENARIO: process.env.QC_CHAOS_SCENARIO, QC_CHAOS_DURATION_MS: process.env.QC_CHAOS_DURATION_MS };
  if (scenario) process.env.QC_CHAOS_SCENARIO = scenario; else delete process.env.QC_CHAOS_SCENARIO;
  process.env.QC_CHAOS_DURATION_MS = String(durationMs);
  let result = null;
  let error = null;
  try {
    result = await runEngineJob({
      config, job: 'live', timeoutMs,
      algorithm: { entry: path.join(fixture, 'main.ts'), className: 'ChaosLive', projectDir: fixture },
      live: { brokerage: { file: brokerageFile, settings: { 'chaos-latency-ms': '30' } } },
      onLog: (level, message) => logs.push(`${level}: ${message}`),
      onPacket: (type, p) => {
        if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, ''));
      },
    });
  } catch (e) {
    error = e;
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  // the algorithm's own log file carries what `algorithm.Error` wrote (the message handler's lines)
  const logFile = fs.existsSync(path.join(outputDir, 'ChaosLive-log.txt')) ? fs.readFileSync(path.join(outputDir, 'ChaosLive-log.txt'), 'utf8') : '';
  const text = [...debug, ...logs, logFile].join('\n');
  fs.writeFileSync(path.join(outputDir, 'host-log.txt'), text);
  const events = (id) => debug.filter((l) => l.startsWith(`OrderEvent ${id} `));
  const end = debug.find((l) => l.startsWith('End ')) ?? '';
  const field = (name) => /(?:^|\s)NAME=(\S+)/.source.replace('NAME', name);
  const endField = (name) => (new RegExp(field(name)).exec(end) ?? [])[1];
  return { result, error, debug, logs, text, events, end, endField };
}

describe('chaos exchange: order reports', () => {
  test('partial fills: the order fills in three parts, the ticket and the holding add up', async () => {
    const r = await runChaos({ chaos: 'partial' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    const first = r.events(1);
    expect(first.filter((l) => / PartiallyFilled /.test(l)), first.join('\n')).toHaveLength(2);
    expect(first.filter((l) => / Filled /.test(l))).toHaveLength(1);
    expect(first.find((l) => / Filled /.test(l))).toMatch(/ticketFilled=1\b/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.result.statistics?.['Total Orders']).toBe('2');
  }, 120_000);

  test('duplicate reports: a second Submitted and a second Filled change nothing', async () => {
    const r = await runChaos({ chaos: 'duplicate' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.endField('first')).toBe('Filled');
    // the duplicate fill is dropped before the transaction handler (which would apply it a second time) and logged
    expect(r.events(1).filter((l) => / Filled /.test(l)), r.events(1).join('\n')).toHaveLength(1);
    // the second Submitted arrives while the order is still open: harmless (the status is Submitted either way)
    expect(r.events(1).filter((l) => / Submitted /.test(l)).length).toBeLessThanOrEqual(2);
    expect(r.text).toMatch(/duplicate fill report for order 1, already filled, ignored/);
  }, 120_000);

  test('rejections: placeOrder returning false, an Invalid report after Submitted, and placeOrder throwing all end as Invalid, the next order fills', async () => {
    for (const [chaos, message] of [['reject-sync', 'rejected the order'], ['reject-async', 'insufficient funds at the exchange'], ['throw', 'placeOrder failed: simulated exchange error 503']]) {
      const r = await runChaos({ chaos });
      expect(r.error, `${chaos}\n${r.text.slice(-3000)}`).toBeNull();
      expect(r.result.hasRuntimeError, `${chaos}\n${r.text.slice(-3000)}`).toBe(false);
      expect(r.endField('first'), `${chaos}\n${r.end}`).toBe('Invalid');
      expect(r.events(1).join('\n'), chaos).toContain(message);
      expect(r.endField('second'), chaos).toBe('Filled');
      expect(Number(r.endField('qty')), chaos).toBeCloseTo(0.5, 9);
      expect(r.endField('open'), chaos).toBe('0');
    }
  }, 300_000);

  test('reports out of order: a Filled before the Submitted leaves the order filled, the holding right', async () => {
    const r = await runChaos({ chaos: 'out-of-order' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('first'), r.end).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.endField('open')).toBe('0');
    // the late acknowledgement is dropped: the strategy sees Filled last, not Submitted
    expect(r.events(1).map((l) => l.split(' ')[2]).pop()).toBe('Filled');
    expect(r.text).toMatch(/stale Submitted report for order 1, already Filled, ignored/);
  }, 120_000);

  test('a fill reported after the cancel was confirmed: the exchange matched it, so the fill is applied and the order ends Filled, logged as an error', async () => {
    const r = await runChaos({ chaos: 'late-fill' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.debug.find((l) => l.startsWith('Cancel requested'))).toBe('Cancel requested ok');
    const statuses = r.events(1).map((l) => l.split(' ')[2]);
    expect(statuses, r.events(1).join('\n')).toEqual(['Submitted', 'CancelPending', 'Canceled', 'Filled']);
    expect(r.endField('first'), r.end).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.text, r.text.slice(-3000)).toMatch(/fill reported for order 1 already Canceled, applied/);
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('a fill for an order LEAN never placed is logged and ignored', async () => {
    const r = await runChaos({ chaos: 'unknown' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.text).toMatch(/Unable to locate order or ticket for order ID 9999/);
    expect(r.events(9999)).toHaveLength(0);
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.endField('first')).toBe('Filled');
  }, 120_000);
});

describe('chaos exchange: connection', () => {
  test('a dropped link with a vanished order and a foreign order: reconnect, the vanished order is cancelled, the foreign one reported', async () => {
    const r = await runChaos({ chaos: 'vanish', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('disconnects')).toBe('1');
    expect(r.endField('reconnects')).toBe('1');
    expect(r.events(1).find((l) => / Canceled /.test(l)), r.events(1).join('\n')).toContain('Order not found at the brokerage after reconnect');
    expect(r.endField('first')).toBe('Canceled');
    expect(r.text).toMatch(/Ignoring unrecognized order \(BrokerId: foreign-1\)/);
    expect(r.endField('second')).toBe('Filled');
    expect(r.endField('open')).toBe('0');
  }, 120_000);

  test('a reconciliation whose getOpenOrders fails is logged, the deployment goes on', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'reconcile-throws:1500:400', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.text).toMatch(/Reconcile\(\): getOpenOrders failed/);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('a flapping link: every disconnect and reconnect reaches the strategy, orders still fill', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'flap:1200:4', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('disconnects')).toBe('4');
    expect(r.endField('reconnects')).toBe('4');
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('the brokerage thread crashes: the deployment ends with a runtime error naming the crash, not a hang', async () => {
    const started = Date.now();
    const r = await runChaos({ chaos: 'plain', scenario: 'crash:1500', durationMs: 20000, timeoutMs: 60_000 });
    const seconds = (Date.now() - started) / 1000;
    expect(r.error, `the run did not end on its own: ${r.error?.message}\n${r.text.slice(-2000)}`).toBeNull();
    expect(r.result.hasRuntimeError || r.result.status === 'RuntimeError', r.text.slice(-3000)).toBe(true);
    expect(r.text).toMatch(/simulated crash of the brokerage thread/);
    expect(seconds, `took ${seconds}s`).toBeLessThan(30);
  }, 90_000);

  test('an exchange that goes silent without disconnecting: the deployment keeps stepping and stops on request', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'silent:1200', durationMs: 4000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.result.status).toBe('Completed');
    expect(r.endField('first')).toBe('Filled');
    expect(Number(r.endField('ticks'))).toBeLessThan(20);
  }, 120_000);
});
