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

async function runChaos({ chaos = 'plain', scenario = '', durationMs = 5000, overrides = {}, settings = {}, timeoutMs = 3 * 60 * 1000, host = 'worker', onStarted }) {
  const outputDir = path.join(runsRoot, `chaos-${chaos}-${scenario.replace(/[^a-z0-9]+/gi, '_') || 'none'}${Object.keys(settings).length ? '-' + Object.values(settings).join('_') : ''}`);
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
      config, job: 'live', timeoutMs, host, onStarted,
      algorithm: { entry: path.join(fixture, 'main.ts'), className: 'ChaosLive', projectDir: fixture },
      live: { brokerage: { file: brokerageFile, settings: { 'chaos-latency-ms': '30', ...settings } } },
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

/**
 * The chaos venue outlives the brokerage instance for one run (QC_CHAOS_STATE_FILE): the fresh instance of a cold kill switch
 * then finds the orders the dead instance placed. `venue()` reads the open orders left at the venue after the run.
 */
async function withVenue(name, run) {
  const file = path.join(runsRoot, `chaos-venue-${name}.json`);
  fs.rmSync(file, { force: true });
  const saved = process.env.QC_CHAOS_STATE_FILE;
  process.env.QC_CHAOS_STATE_FILE = file;
  try {
    const r = await run();
    r.venue = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { open: [] });
    return r;
  } finally {
    if (saved === undefined) delete process.env.QC_CHAOS_STATE_FILE; else process.env.QC_CHAOS_STATE_FILE = saved;
  }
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
    // the replay carries the trade id of the fill, so it is dropped by its id (round 104 keeps the ids of a closed order);
    // a replay without an id is dropped by the status ("already filled")
    expect(r.text).toMatch(/fill 'trade-1-0' of order 1 reported again, ignored|duplicate fill report for order 1, already filled, ignored/);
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

  test('review of round 110: a reconciliation whose order lookup fails leaves the unverified orders alone, it does not cancel them', async () => {
    // the order filled at the exchange while the link was down (dark-fill: no report), so it is gone from the venue's open
    // orders; getOrders, which would say Filled, fails during the reconciliation. Nothing is known about the order, which is
    // not the same as the exchange having lost it: marking it Canceled in LEAN while the exchange filled it leaves a position
    // on the account that LEAN does not hold. The order stays as it was, the strategy is warned, the positions differ for now
    const r = await runChaos({ chaos: 'dark-fill', scenario: 'lookup-throws:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.text).toMatch(/simulated order lookup outage/);
    expect(r.text, r.events(1).join('\n')).not.toMatch(/Order not found at the brokerage after reconnect/);
    expect(r.endField('first'), r.events(1).join('\n')).not.toBe('Canceled');
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile .*order 1 .*could not be looked up/);
    expect(r.text).toMatch(/positions differ after the reconnect/);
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

describe('chaos exchange: round 98, what the engine takes off the adapter', () => {
  test('a partial fill replayed with the same trade id is counted once', async () => {
    const r = await runChaos({ chaos: 'dup-partial' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    const first = r.events(1);
    expect(first.filter((l) => / PartiallyFilled /.test(l)), first.join('\n')).toHaveLength(2);
    expect(first.filter((l) => / Filled /.test(l))).toHaveLength(1);
    expect(r.text).toMatch(/fill 'trade-1-1' of order 1 reported again, ignored/);
    expect(r.endField('qty')).toBe('1.5'); // 1 from the first order, 0.5 from the second
    expect(r.endField('first')).toBe('Filled');
  }, 120_000);

  test('fills reported as cumulative quantities and average prices: the increments are applied, a report with no new quantity is dropped', async () => {
    const r = await runChaos({ chaos: 'cumulative' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    const first = r.events(1);
    expect(first.filter((l) => / PartiallyFilled /.test(l)), first.join('\n')).toHaveLength(2);
    expect(first.filter((l) => / Filled /.test(l))).toHaveLength(1);
    expect(first.find((l) => / Filled /.test(l))).toMatch(/ticketFilled=1\b/);
    // the repeated final report carries the trade id of the last fill: dropped by its id (round 104); one without an id is
    // dropped for bringing no new quantity
    expect(r.text).toMatch(/fill 'trade-1-2' of order 1 reported again, ignored|order 1 reported Filled with no new quantity, ignored/);
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('an order filled while the link was down: getOrder tells the reconciliation, the fill is caught up instead of a cancel', async () => {
    const r = await runChaos({ chaos: 'dark-fill', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    expect(r.endField('first')).toBe('Filled');
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile .*filled 1 @ .* while the link was down/);
    expect(r.text).not.toMatch(/positions differ after the reconnect/);
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('a placeOrder that fails after the exchange took the order: the order is recovered through getOrder, not reported Invalid', async () => {
    const r = await runChaos({ chaos: 'timeout-place' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    const first = r.events(1);
    expect(first.find((l) => / Submitted /.test(l)), first.join('\n')).toContain('recovered after a failed placeOrder');
    expect(first.some((l) => / Invalid /.test(l))).toBe(false);
    expect(r.text).toMatch(/BrokerageMessage Warning placeOrder .*placeOrder of order 1 failed \(simulated timeout .*\) but the exchange holds the order/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('an update the exchange refuses fails the request: the strategy gets the failed event and the error line, the order stays open', async () => {
    const r = await runChaos({ chaos: 'update-refused' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    // the request itself is accepted for processing (LEAN answers Processing); the refusal comes back as an event
    expect(r.debug.find((l) => /^Update /.test(l))).toMatch(/^Update ok/);
    expect(r.events(1).find((l) => /Brokerage failed to update order/.test(l)), r.events(1).join('\n')).toMatch(/ Submitted /);
    expect(r.text).toMatch(/Brokerage failed to update order with id 1/);
    expect(r.text).toMatch(/updateOrder of order 1 was refused/);
    expect(r.endField('first')).toBe('Submitted');
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('the silence watcher: an exchange that stops talking is reported disconnected, and reconnected when it resumes', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'silent:1200:1500', durationMs: 5000, settings: { 'chaos-heartbeat-ms': '500' } });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('disconnects')).toBe('1');
    expect(r.endField('reconnects')).toBe('1');
    expect(r.text).toMatch(/no messages from the brokerage for \d+ s/);
    expect(r.text).toMatch(/messages from the brokerage resumed/);
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('an order the exchange took and never reported gets a Warning after the acknowledgement timeout', async () => {
    const r = await runChaos({ chaos: 'no-ack', settings: { 'chaos-ack-ms': '400' } });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.text).toMatch(/BrokerageMessage Warning order-ack .*no report for order 1 within 0 s/);
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);
});

describe('chaos exchange: the process host (--debug inspector)', () => {
  test('the engine process is aborted: a fresh brokerage instance in the parent runs the kill switch, and the order resting at the venue is cancelled', async () => {
    const started = Date.now();
    // the venue outlives the instance (round 110): the fresh instance must find the resting order and cancel it, which a kill
    // switch that only knew its own placements did not (every cancel came back false, in silence)
    const r = await withVenue('process-abort', () => runChaos({ chaos: 'resting', durationMs: 20000, timeoutMs: 60_000, host: 'process', onStarted: (control) => setTimeout(() => control.abort('simulated crash of the engine process'), 2500) }));
    const seconds = (Date.now() - started) / 1000;
    expect(r.error?.message, r.text.slice(-2000)).toMatch(/aborted: simulated crash of the engine process/);
    expect(r.text).toMatch(/the engine process is gone and its transport with it; a fresh brokerage instance runs the kill switch/);
    expect(r.text).toMatch(/running the kill switch \(cancel-orders\)/);
    expect(r.text).not.toMatch(/cold kill switch failed/);
    expect(r.text).toMatch(/1 open order\(s\) of a previous instance found at the venue: chaos-1/);
    expect(r.text).toMatch(/cancelled chaos-1/);
    expect(r.text).toMatch(/kill switch: 1 of 1 open order\(s\) cancelled/);
    expect(r.venue().open).toEqual([]);
    expect(seconds, `took ${seconds}s`).toBeLessThan(40);
  }, 90_000);
});

describe('chaos exchange: the account calls that no longer block the loop', () => {
  test('the daily cash sync is requested and applied through events, the loop keeps stepping', async () => {
    // the sync is due at once: from midnight New York, and not yet done today
    const r = await runChaos({ chaos: 'plain', overrides: { 'live-brokerage-cash-sync-time': '00:00', 'live-brokerage-cash-synced-at-start': false } });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.text).toMatch(/PerformCashSync\(\): cash balance requested/);
    expect(r.text).toMatch(/PerformCashSync\(\): cash balance applied/);
    expect(r.text).not.toMatch(/maximum number of attempts for brokerage cash sync/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('the reconciliation after a reconnect is requested and answered by an event', async () => {
    const r = await runChaos({ chaos: 'dark-fill', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.text).toMatch(/Reconcile\(\): requested for 1 open order\(s\) of LEAN/);
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    expect(r.endField('first')).toBe('Filled');
  }, 120_000);
});

describe('chaos exchange: the reconciliation snapshot against the fill reports (round 101)', () => {
  test('a fill the reconciliation credited from the fills list is reported later by the exchange: dropped by its trade id', async () => {
    const r = await runChaos({ chaos: 'late-report', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    expect(r.text).toMatch(/fill 'trade-1-0' of order 1 reported again, ignored/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('without a fills list and without a trade id the late report is absorbed by quantity, the position is not doubled', async () => {
    const r = await runChaos({ chaos: 'late-report-anonymous', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    expect(r.text).toMatch(/matches one the reconciliation credited, ignored|1 of the fill report for order 1 absorbed/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('fills listed without ids and rounded differently from the report: matched within a tick, the position is not doubled', async () => {
    const r = await runChaos({ chaos: 'late-report-rounded', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    expect(r.text).toMatch(/matches one the reconciliation credited, ignored|duplicate fill report for order 1, already filled, ignored/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);

  test('a new fill reported before the late report of the credited one keeps its own price; the late report is dropped', async () => {
    const r = await runChaos({ chaos: 'race-order', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    const fills = r.events(1).map((l) => /(PartiallyFilled|Filled) fill=(\S+) @ (\S+)/.exec(l)).filter(Boolean).map((m) => ({ quantity: Number(m[2]), price: Number(m[3]) }));
    // the credited 0.6 at the limit price, then the new 0.4 at a price 10 % higher; the late report of the 0.6 never counts
    expect(fills.map((f) => f.quantity)).toEqual([0.6, 0.4]);
    expect(fills[1].price / fills[0].price).toBeCloseTo(1.1, 3);
    // the late report comes once the order is Filled: dropped by its trade id, or as a fill for an order already filled
    expect(r.text).toMatch(/fill 'trade-1-0' of order 1 reported again, ignored|duplicate fill report for order 1, already filled, ignored/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
    // the holding's average price is the weighted price of the three fills as they were reported
    const second = r.events(2).map((l) => / Filled fill=(\S+) @ (\S+)/.exec(l)).filter(Boolean).map((m) => ({ quantity: Number(m[1]), price: Number(m[2]) }));
    const all = [...fills, ...second];
    const expected = all.reduce((sum, f) => sum + f.quantity * f.price, 0) / all.reduce((sum, f) => sum + f.quantity, 0);
    expect(Number(r.endField('avg'))).toBeCloseTo(expected, 2);
  }, 120_000);

  test('a fill reported after the reconciliation read the order open: LEAN is ahead of the snapshot, nothing is taken back', async () => {
    const r = await runChaos({ chaos: 'fill-after-snapshot', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.text).toMatch(/order 1: LEAN is ahead of the snapshot \(0\.4 filled against 0 in it\), nothing to catch up/);
    expect(r.events(1).some((l) => /fill=-/.test(l)), r.events(1).join('\n')).toBe(false);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('qty')).toBe('1.5');
  }, 120_000);
});

describe('chaos exchange: round 110, JsBrokerage and LiveSnapshots re-read', () => {
  test('a Canceled report after the fill (a cancel the exchange acknowledged late): the order stays Filled, the report is stale', async () => {
    const r = await runChaos({ chaos: 'cancel-after-fill' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.events(1).find((l) => / Filled /.test(l)), r.events(1).join('\n')).toBeTruthy();
    // LEAN's own handler would set the status of a filled order to Canceled (it guards Invalid only): the brokerage drops it
    expect(r.text).toMatch(/stale Canceled report for order 1, already Filled, ignored/);
    expect(r.events(1).find((l) => / Canceled /.test(l)), r.events(1).join('\n')).toBeUndefined();
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
  }, 120_000);

  test('a market order filled while the link was down, reported with no price: the catch-up takes the market price, not zero', async () => {
    const r = await runChaos({ chaos: 'dark-fill-market', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    const caughtUp = r.events(1).find((l) => / Filled /.test(l));
    expect(caughtUp, r.events(1).join('\n')).toContain('Fill caught up by the reconciliation');
    const price = Number(/@ (\S+) fee=/.exec(caughtUp)[1]);
    const marketPrice = Number(/@ (\S+) fee=/.exec(r.events(2).find((l) => / Filled /.test(l)))[1]);
    expect(marketPrice).toBeGreaterThan(0);
    // a market order carries no price of its own and the snapshot gave none: the fill used to be credited at 0
    expect(price, caughtUp).toBeGreaterThan(0.9 * marketPrice);
    expect(price).toBeLessThan(1.1 * marketPrice);
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile .*filled 1 @ .* while the link was down.*the market price stands in/);
    expect(r.endField('first')).toBe('Filled');
    expect(Number(r.endField('avg'))).toBeGreaterThan(0.9 * marketPrice);
    expect(Number(r.endField('cash'))).toBeLessThan(100000 - 1.4 * marketPrice);
  }, 120_000);

  test('round 114: a fill report without a price is applied at the market price with a warning, never booked at 0', async () => {
    const r = await runChaos({ chaos: 'fill-no-price' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    const fill = r.events(1).find((l) => / Filled /.test(l));
    expect(fill, r.events(1).join('\n')).toBeTruthy();
    const price = Number(/@ (\S+) fee=/.exec(fill)[1]);
    const marketPrice = Number(/@ (\S+) fee=/.exec(r.events(2).find((l) => / Filled /.test(l)))[1]);
    expect(marketPrice).toBeGreaterThan(0);
    // the report said nothing about the price: the security's price at the time stands in (the fill used to be applied at 0,
    // the position on the books for nothing and the cash untouched)
    expect(price, fill).toBeGreaterThan(0.9 * marketPrice);
    expect(price).toBeLessThan(1.1 * marketPrice);
    expect(r.text).toMatch(/JsBrokerage\.ParseOrderEvent\(\): the Filled report of order 1 carries a fill of 1 without a price; the market price \S+ stands in/);
    expect(r.text).toMatch(/BrokerageMessage Warning MissingFillPrice/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(Number(r.endField('avg'))).toBeGreaterThan(0.9 * marketPrice);
    expect(Number(r.endField('cash'))).toBeLessThan(100000 - 1.4 * marketPrice);
  }, 120_000);

  test('a cancel the exchange acknowledged and lost: the reconciliation after the reconnect warns that the order LEAN holds Canceled is open at the brokerage', async () => {
    const r = await runChaos({ chaos: 'phantom-cancel', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.endField('first')).toBe('Canceled');
    // used to be skipped without a word: an order LEAN had closed, still working at the venue
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile order 1 is Canceled in LEAN but open at the brokerage \(chaos-1\)/);
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);
});

describe('chaos exchange: round 110, a malformed message of the exchange', () => {
  test('a tick without a price and one without a time are dropped with an error line; the good ticks of the same push and the deployment go on', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'bad-tick:1500' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.text).toMatch(/bad ticks pushed/);
    // the data codec names what it dropped instead of throwing out of the push into the exchange's timer (which killed the
    // thread); the transport may hand the two pushes to the engine as one, so the counts are summed over the lines
    const dropped = r.text.split('\n').filter((l) => /NodeDataQueueHandler\.Push\(\): ticks for BTCUSD: \d+ of \d+ point\(s\) dropped, a value is not finite or out of range \(/.test(l));
    expect(dropped.length, r.text.slice(-3000)).toBeGreaterThanOrEqual(1);
    const counts = dropped.map((l) => /(\d+) of (\d+) point/.exec(l)).map((m) => [Number(m[1]), Number(m[2])]);
    expect(counts.reduce((sum, [d]) => sum + d, 0), dropped.join('\n')).toBe(2); // the NaN price and the infinite time
    // of at least the four ticks pushed: the transport batches the pushes of one event loop turn per stream, so the ticks of the
    // regular 100 ms stream that fall into the same turn join the batch ("2 of 6" in a CI run of main, 2027-01-01)
    expect(counts.reduce((sum, [, n]) => sum + n, 0), dropped.join('\n')).toBeGreaterThanOrEqual(4);
    expect(dropped.join('\n')).toMatch(/point \d: price/);
    expect(dropped.join('\n')).toMatch(/point \d: time/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('ticks'))).toBeGreaterThan(20);
  }, 120_000);
});

describe('chaos exchange: round 113, a malformed order report of the exchange', () => {
  test('a fill whose quantity is not a number is dropped with a line naming the field; a batch that holds a fill without a price keeps its good report; the deployment goes on', async () => {
    const r = await runChaos({ chaos: 'bad-report' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.text).toMatch(/bad reports pushed/);
    // the two bad reports and the balance that is not a number: each dropped by name, never a bare exception of the JSON reader
    expect(r.text).toMatch(/JsBrokerage\.HandleEvent\(\): orderEvent report of order 1 dropped: 'fillQuantity' is null/);
    expect(r.text).toMatch(/JsBrokerage\.HandleEvent\(\): orderEvents report of order 9999 dropped: 'fillPrice' is null/);
    expect(r.text).toMatch(/JsBrokerage\.HandleEvent\(\): accountChanged report dropped: 'cashBalance' is null/);
    expect(r.text).toMatch(/JsBrokerage\.HandleEvent\(\): orderIdChanged report dropped: 'orderId' is null/);
    expect(r.text).not.toMatch(/brokerage event \w+ failed/);
    expect(r.text).not.toMatch(/Null object cannot be converted/);
    // the strategy hears of it through the message handler (algorithm.Error → the algorithm log)
    expect(r.text).toMatch(/BrokerageMessage Warning .*orderEvent report of order 1 dropped/);
    // the good report of the batch was applied: the first order is filled once, at the reported price, and the second fills after it
    expect(r.events(1).filter((l) => / Filled /.test(l)), r.events(1).join('\n')).toHaveLength(1);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
  }, 120_000);
});

describe('chaos exchange: round 113, a malformed snapshot of the account', () => {
  test('a holding whose quantity is not a number at the start: the deployment does not start, and the error names the field and the snapshot', async () => {
    const eth = { symbol: { value: 'ETHUSD', market: 'coinbase', securityType: 'Crypto' }, quantity: Number.NaN, averagePrice: 150, marketPrice: 155 };
    const r = await runChaos({ chaos: 'plain', settings: { 'chaos-holdings': JSON.stringify([eth]) } });
    // the setup handler reports the brokerage's exception as the deployment's error (upstream AddInitializationError)
    expect(r.text).toMatch(/holding snapshot cannot be read: 'quantity' is null \(NaN, Infinity or undefined in JavaScript\): \{"symbol":\{"value":"ETHUSD"/);
    expect(r.text).not.toMatch(/Null object cannot be converted/);
    expect(r.end).toBe('');
  }, 120_000);

  test('a holding whose quantity is not a number after the reconnect is dropped by name, the other positions are compared, the deployment goes on', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'disconnect:1500:400', durationMs: 6000, settings: { 'chaos-bad-holding-after-reconnect': '1' } });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.text).toMatch(/JsBrokerage\.Reconcile\(\): holding snapshot cannot be read: 'quantity' is null \(NaN, Infinity or undefined in JavaScript\): \{"symbol":\{"value":"ETHUSD".*; the position is left out of the comparison/);
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile .*holding snapshot cannot be read/);
    expect(r.text).not.toMatch(/brokerage event reconcile failed|Null object cannot be converted/);
    // the real position was compared and agrees: no difference is reported for it
    expect(r.text).not.toMatch(/positions differ after the reconnect: .*BTCUSD/);
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
  }, 120_000);

  test('an open order whose quantity is not a number after the reconnect: the reconciliation stops by name and cancels nothing, the deployment goes on', async () => {
    // a resting limit order, open at the venue and in LEAN: a reconciliation that cannot read the open list must not cancel it
    const r = await runChaos({ chaos: 'resting', scenario: 'disconnect:1500:400', durationMs: 6000, settings: { 'chaos-bad-order-after-reconnect': '1' } });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    expect(r.text).toMatch(/JsBrokerage\.Reconcile\(\): the open orders of the brokerage cannot be read, nothing is reconciled: order snapshot cannot be read: 'quantity' is null \(NaN, Infinity or undefined in JavaScript\): \{"id":0,"brokerIds":\["garbled-1"\]/);
    expect(r.text).toMatch(/BrokerageMessage Warning reconcile .*the open orders of the brokerage cannot be read/);
    expect(r.text).not.toMatch(/brokerage event reconcile failed|Null object cannot be converted/);
    expect(r.events(1).find((l) => / Canceled /.test(l)), r.events(1).join('\n')).toBeUndefined();
    expect(r.endField('first')).toBe('Submitted');
    expect(r.endField('open')).toBe('1');
  }, 120_000);
});

describe('chaos exchange: round 110, the setup handler with an account that already holds a position', () => {
  // the second run has the daily cash sync due at the start (the wall clock of a CI run at 11:00 New York is past the default
  // 07:45): the balances the exchange answers land next to the fills of the first order (round 113, a CI failure of the first run)
  test.each([['default', {}], ['cash sync at the start', { 'live-brokerage-cash-sync-time': '00:00' }]])('a holding of a symbol the strategy never added is put on the books and subscribed at the start; the strategy trades as usual (%s)', async (_label, overrides) => {
    const eth = { symbol: { value: 'ETHUSD', market: 'coinbase', securityType: 'Crypto' }, quantity: 2, averagePrice: 150, marketPrice: 155 };
    const r = await runChaos({ chaos: 'plain', settings: { 'chaos-holdings': JSON.stringify([eth]) }, overrides });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    // LEAN's setup handler reads the holding from the brokerage and adds the security the strategy did not ask for...
    expect(r.text).toMatch(/BrokerageSetupHandler\.Setup\(\): Has existing holding: ETHUSD/);
    // ...which the live feed subscribes through the node data queue handler like any other
    expect(r.text).toMatch(/DataManager\.AddSubscription\(\): Added ETHUSD/);
    expect(r.endField('first'), r.text.slice(-4000)).toBe('Filled');
    expect(r.endField('second'), r.text.slice(-4000)).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    // the position is on the books with the brokerage's average price, next to what the strategy bought
    expect(r.endField('held')).toMatch(/^BTCUSD:1\.5@\S+,ETHUSD:2@150$/);
  }, 120_000);
});

describe('chaos exchange: round 110, the transaction handler on the algorithm thread', () => {
  test('an order placed from inside the fill event of another: the request is processed at once, re-entering the handler, both fill', async () => {
    const r = await runChaos({ chaos: 'chain' });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.debug.find((l) => /^Placed second 2 from the fill event of the first/.test(l)), r.debug.join('\n')).toBeTruthy();
    // the second order's events come after the first one's fill, in order
    const order = r.debug.filter((l) => /^OrderEvent /.test(l)).map((l) => l.split(' ').slice(1, 3).join(' '));
    expect(order.indexOf('1 Filled')).toBeLessThan(order.indexOf('2 Submitted'));
    expect(order.indexOf('2 Submitted')).toBeLessThan(order.indexOf('2 Filled'));
    expect(r.endField('first')).toBe('Filled');
    expect(r.endField('second')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
  }, 120_000);
});

describe('chaos exchange: round 110, the credit of the reconciliation is spent, not kept', () => {
  // The reconciliation credits a fill it finds in a snapshot without a fills list as one anonymous credit (quantity, price),
  // kept so that the brokerage's own later report of that fill is told from a new one. Reports are absorbed against the
  // credited quantity when they match no signature; the signature itself was never reduced by what they absorbed. So an
  // exchange that replays the execution stream of the credited fill in two parts left the whole signature standing, and
  // the rest of a limit order filling at its price, the same quantity and price as the credit, matched it: the report was
  // taken for the replay, applied with no quantity, and the order closed Filled with half its quantity on the ticket while
  // the exchange held all of it.
  test('a credited fill replayed in two parts, then the other half filling at the same price: the new fill is applied in full', async () => {
    const r = await runChaos({ chaos: 'split-report', scenario: 'disconnect:1500:700', durationMs: 6000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    const first = r.events(1);
    expect(first.find((l) => / PartiallyFilled /.test(l)), first.join('\n')).toContain('Fill caught up by the reconciliation');
    // the two replayed reports are absorbed by the credit: the first by quantity (it matches no signature), the second by
    // the signature the first left behind (0.2 at the price), or by quantity again
    expect(r.text).toMatch(/0\.3 of the fill report for order 1 absorbed/);
    expect(r.text).toMatch(/0\.2 of the fill report for order 1 absorbed|the report of a fill of 0\.2 @ \S+ for order 1 matches one the reconciliation credited, ignored/);
    // the other half is a new fill: applied with its quantity, the ticket holds the whole order
    const filled = first.find((l) => / Filled /.test(l));
    expect(filled, first.join('\n')).toMatch(/fill=0\.5 /);
    expect(filled).toMatch(/ticketFilled=1\b/);
    expect(r.endField('first')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
    expect(r.text).not.toMatch(/positions differ/);
  }, 120_000);
});

describe('chaos exchange: round 110, an order in flight during the reconciliation', () => {
  // The reconciliation after a reconnect cancels, in LEAN, every open order of LEAN that the brokerage lists nowhere and
  // knows nothing about. An order whose placeOrder() has not returned yet is exactly that: on its way to the exchange, not
  // yet in its open orders, not yet findable by any id. The network blip that dropped the link is also what delays the
  // placement, so the two coincide. LEAN then held the order Canceled while the exchange accepted it a moment later and
  // worked it: the strategy saw no open order and could place another, and the fill came in on a Canceled order.
  test('a placeOrder() still pending when the reconciliation runs: the order is left alone, not cancelled as missing', async () => {
    const r = await runChaos({ chaos: 'slow-place', scenario: 'disconnect:1200:600', durationMs: 7000 });
    expect(r.error, r.text.slice(-3000)).toBeNull();
    expect(r.result.hasRuntimeError, r.text.slice(-3000)).toBe(false);
    expect(r.endField('reconnects')).toBe('1');
    const first = r.events(1);
    expect(first.some((l) => / Canceled /.test(l)), first.join('\n')).toBe(false);
    expect(r.text).not.toMatch(/Order not found at the brokerage after reconnect/);
    expect(r.text).toMatch(/order 1 .*in flight/);
    expect(first.some((l) => / Filled /.test(l)), first.join('\n')).toBe(true);
    expect(r.endField('first')).toBe('Filled');
    expect(Number(r.endField('qty'))).toBeCloseTo(1.5, 9);
  }, 120_000);
});

describe('chaos exchange: round 110, a thread taken for frozen is ended before a fresh instance acts', () => {
  // The kill switch asked of a thread that neither confirms nor beats for the grace is given to a fresh instance (round 107,
  // the grace at least two heartbeat periods since round 109). The verdict rests on a silence, and a thread alive in a long
  // synchronous stretch (a blocking HTTP helper, a synchronous retry loop inside the brokerage's own kill switch) is silent
  // too: declared frozen, it resumes a moment later and runs its kill switch next to the fresh instance's. For
  // `cancel-orders` that is two rounds of cancellations; for `liquidate` two market orders per position, and the second
  // flips the position instead of closing it. The thread that cannot run the kill switch must be gone before the fresh
  // instance connects.
  test('a kill switch blocked synchronously past the grace: the original thread is terminated before the fresh instance connects, and never resumes', async () => {
    const marker = path.join(runsRoot, 'chaos-kill-switch-resumed.marker');
    fs.rmSync(marker, { force: true });
    fs.rmSync(`${marker}.armed`, { force: true });
    const saved = { QC_CHAOS_KILL_SWITCH_BLOCK_MS: process.env.QC_CHAOS_KILL_SWITCH_BLOCK_MS, QC_CHAOS_KILL_SWITCH_MARKER: process.env.QC_CHAOS_KILL_SWITCH_MARKER };
    // the block outlasts the grace (3 s) by less than the fresh instance needs to boot and cancel: left alive, the thread resumed
    // while the fresh instance was at work (the marker file was written before the change)
    process.env.QC_CHAOS_KILL_SWITCH_BLOCK_MS = '4000';
    process.env.QC_CHAOS_KILL_SWITCH_MARKER = marker;
    let r;
    try {
      r = await withVenue('slow-kill-switch', () => runChaos({ chaos: 'resting', durationMs: 20000, timeoutMs: 60_000, overrides: { 'live-brokerage-kill-switch-timeout': 30_000 }, onStarted: (control) => setTimeout(() => control.abort('simulated death of the engine while the brokerage would run a slow kill switch'), 3000) }));
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    expect(r.error?.message, r.text.slice(-2000)).toMatch(/aborted: simulated death of the engine while the brokerage would run a slow kill switch/);
    expect(r.text).toMatch(/the brokerage thread has neither confirmed the kill switch nor turned its event loop for \d+ s since it was asked: the thread is frozen and cannot run it/);
    expect(r.text).toMatch(/a fresh brokerage instance runs the kill switch/);
    // the thread is ended before the fresh instance is started, and so never resumes what it was doing
    const ended = r.logs.findIndex((l) => /the brokerage thread is terminated before a fresh instance runs the kill switch/.test(l));
    const fresh = r.logs.findIndex((l) => /a fresh brokerage instance runs the kill switch/.test(l));
    expect(ended, r.text.slice(-3000)).toBeGreaterThanOrEqual(0);
    expect(ended).toBeLessThan(fresh);
    expect(r.text).not.toMatch(/kill switch resumed after the synchronous block/);
    expect(fs.existsSync(marker), 'the thread taken for frozen resumed its kill switch next to the fresh instance').toBe(false);
    // and the fresh instance did the work: the order resting at the venue is cancelled once, by it
    expect(r.text).toMatch(/cancelled chaos-1/);
    expect(r.text).toMatch(/kill switch: 1 of 1 open order\(s\) cancelled/);
    expect(r.venue().open).toEqual([]);
  }, 120_000);
});

describe('chaos exchange: round 104', () => {
  test('an order resting at the exchange before the deployment: its fill is reported under the exchange id only and reaches the order LEAN numbered at start', async () => {
    const r = await runChaos({ chaos: 'plain', scenario: 'preexisting:1500', durationMs: 6000 });
    expect(r.error).toBeNull();
    // LEAN gave the resting order id 1 at start; the strategy's own orders are 2 and 3
    expect(r.events(1).find((l) => / Filled /.test(l)), r.text).toMatch(/fill=0\.25 /);
    expect(r.events(1).find((l) => / Filled /.test(l))).toContain('the resting order filled');
    expect(r.events(2).some((l) => / Filled /.test(l)), r.events(2).join('\n')).toBe(true);
    expect(Number(r.endField('qty'))).toBeCloseTo(1.75, 6);
    expect(r.text).toMatch(/report for brokerage id\(s\) pre-1 is order 1 of LEAN/);
  }, 120_000);

  test('a partial fill replayed after the order was cancelled: dropped by its trade id, the position is not doubled', async () => {
    const r = await runChaos({ chaos: 'cancel-replay', durationMs: 6000 });
    expect(r.error).toBeNull();
    const first = r.events(1);
    expect(first.filter((l) => / PartiallyFilled /.test(l)), first.join('\n')).toHaveLength(1);
    expect(first.some((l) => / Canceled /.test(l))).toBe(true);
    expect(r.endField('first')).toBe('Canceled');
    expect(Number(r.endField('qty'))).toBeCloseTo(0.8, 6);
    expect(r.text).toMatch(/fill 'trade-1-0' of order 1 reported again, ignored/);
  }, 120_000);

  test('a placeOrder that never settles is reported by the acknowledgement watcher, the next order fills', async () => {
    const r = await runChaos({ chaos: 'hang-place', durationMs: 6000, settings: { 'chaos-ack-ms': '500' } });
    expect(r.error).toBeNull();
    expect(r.text).toMatch(/placeOrder\(\) of order 1 has not returned within 1 s/);
    expect(r.events(2).some((l) => / Filled /.test(l)), r.events(2).join('\n')).toBe(true);
  }, 120_000);

  test('the kill switch is not run for a job that failed before the engine started', async () => {
    const outputDir = path.join(runsRoot, 'chaos-no-provider');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'ChaosLive', parameters: { chaos: 'plain' },
      overrides: { ...LIVE_ENGINE_DEFAULTS, 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage': brokerageFile, 'js-brokerage-name': 'Chaos Exchange', 'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler' },
    });
    const logs = [];
    let error = null;
    try {
      await runEngineJob({
        config, job: 'live', timeoutMs: 120_000,
        algorithm: { entry: path.join(fixture, 'main.ts'), className: 'ChaosLive', projectDir: fixture },
        live: { brokerage: { file: brokerageFile, settings: { 'chaos-latency-ms': '30' } }, dataProvider: 'no-such-provider' },
        onLog: (level, message) => logs.push(`${level}: ${message}`),
      });
    } catch (e) { error = e; }
    expect(error?.message).toMatch(/cannot find the live data provider 'no-such-provider'/);
    expect(logs.join('\n')).not.toMatch(/running the kill switch/);
    expect(logs.join('\n')).toMatch(/the kill switch is not run/);
  }, 120_000);

  test('round 105: a data provider whose initialize() throws ends the deployment with its error; the engine never connected, so the kill switch is not run', async () => {
    const outputDir = path.join(runsRoot, 'chaos-broken-provider');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'ChaosLive', parameters: { chaos: 'plain' },
      overrides: { ...LIVE_ENGINE_DEFAULTS, 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage': brokerageFile, 'js-brokerage-name': 'Chaos Exchange', 'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler' },
    });
    const logs = [];
    let error = null;
    try {
      await runEngineJob({
        config, job: 'live', timeoutMs: 120_000,
        algorithm: { entry: path.join(fixture, 'main.ts'), className: 'ChaosLive', projectDir: fixture },
        live: { brokerage: { file: brokerageFile, settings: { 'chaos-latency-ms': '30' } }, dataProvider: 'broken' },
        onLog: (level, message) => logs.push(`${level}: ${message}`),
      });
    } catch (e) { error = e; }
    expect(error?.message, logs.join('\n')).toMatch(/the data folder of the broken provider is gone/);
    expect(logs.join('\n')).not.toMatch(/running the kill switch/);
    expect(logs.join('\n')).toMatch(/the job ended before the engine connected to the brokerage, the kill switch is not run/);
  }, 120_000);
});

describe('chaos exchange: round 107, a brokerage thread that stops turning', () => {
  // The brokerage thread is alive but its event loop never turns again (a synchronous loop inside the brokerage: a busy wait
  // for a socket, a synchronous HTTP helper). Nothing reaches the engine from it (no ticks, no reports, none of its own
  // watchers fire: they are timers of that thread) and nothing the engine posts to it is read (orders, the stop). Before
  // round 107 the engine had no sign of life of the thread itself: the heartbeat of the engine thread kept the watchdog
  // quiet, the deployment stepped on a dead link until its maximum runtime, and the strategy's orders went nowhere unseen.
  test('placeOrder() spins forever: the deployment ends with a runtime error naming the frozen thread within the transport timeout, instead of stepping on a dead link until the maximum runtime', async () => {
    const started = Date.now();
    const r = await runChaos({ chaos: 'freeze-place', durationMs: 4000, timeoutMs: 60_000, overrides: { 'live-brokerage-transport-timeout': 3000 } });
    const seconds = (Date.now() - started) / 1000;
    expect(r.error, `the run did not end on its own: ${r.error?.message}\n${r.text.slice(-2000)}`).toBeNull();
    expect(r.result.hasRuntimeError || r.result.status === 'RuntimeError', r.text.slice(-3000)).toBe(true);
    expect(r.text).toMatch(/the brokerage thread has not turned its event loop for \d+ s/);
    // the order LEAN handed to the brokerage ("accepted for sending") never got a report, not even Submitted: the deployment
    // ends saying why instead of waiting for one forever (LEAN skips onEndOfAlgorithm after a runtime error, so no End line)
    expect(r.debug).toContain('Placed first 1');
    expect(r.events(1)).toEqual([]);
    expect(seconds, `took ${seconds}s`).toBeLessThan(30);
  }, 90_000);

  test('a thread frozen between the calls (a timer that never returns): detected the same way, and the stop of the deployment does not wait for a brokerage that cannot answer', async () => {
    const started = Date.now();
    const r = await runChaos({ chaos: 'plain', scenario: 'freeze:1500', durationMs: 20000, timeoutMs: 60_000, overrides: { 'live-brokerage-transport-timeout': 3000 } });
    const seconds = (Date.now() - started) / 1000;
    expect(r.error, `the run did not end on its own: ${r.error?.message}\n${r.text.slice(-2000)}`).toBeNull();
    expect(r.result.hasRuntimeError || r.result.status === 'RuntimeError', r.text.slice(-3000)).toBe(true);
    expect(r.text).toMatch(/the brokerage thread has not turned its event loop for \d+ s/);
    // the first order filled before the freeze; the deployment did not sit out the 5 s stop confirmation of a thread that cannot answer
    expect(r.events(1).some((l) => / Filled /.test(l)), r.events(1).join('\n')).toBe(true);
    expect(seconds, `took ${seconds}s`).toBeLessThan(30);
  }, 90_000);

  test('the engine dies while the thread is frozen: the kill switch it cannot run is given to a fresh instance, which cancels the resting order, instead of a minute waited for a confirmation that cannot come', async () => {
    const started = Date.now();
    // the engine is aborted before the adapter would notice the freeze (the transport timeout keeps its 60 s default here):
    // the parent's kill switch meets a thread that neither confirms nor beats
    const r = await withVenue('frozen', () => runChaos({ chaos: 'resting', scenario: 'freeze:1500', durationMs: 20000, timeoutMs: 60_000, overrides: { 'live-brokerage-kill-switch-timeout': 20_000 }, onStarted: (control) => setTimeout(() => control.abort('simulated death of the engine while the brokerage thread is frozen'), 3000) }));
    const seconds = (Date.now() - started) / 1000;
    expect(r.error?.message, r.text.slice(-2000)).toMatch(/aborted: simulated death of the engine while the brokerage thread is frozen/);
    expect(r.text).toMatch(/the brokerage thread has neither confirmed the kill switch nor turned its event loop for \d+ s since it was asked: the thread is frozen and cannot run it/);
    expect(r.text).toMatch(/the brokerage thread could not run the kill switch; a fresh brokerage instance runs the kill switch/);
    expect(r.text).toMatch(/running the kill switch \(cancel-orders\)/);
    expect(r.text).not.toMatch(/cold kill switch failed/);
    expect(r.text).not.toMatch(/the kill switch did not confirm within/); // the 20 s wait was not sat out
    // the fresh instance finds the resting order at the venue and cancels it (round 110)
    expect(r.text).toMatch(/cancelled chaos-1/);
    expect(r.text).toMatch(/kill switch: 1 of 1 open order\(s\) cancelled/);
    expect(r.venue().open).toEqual([]);
    expect(seconds, `took ${seconds}s`).toBeLessThan(30);
  }, 90_000);
});
