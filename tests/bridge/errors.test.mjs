/**
 * Error paths and resources (block 6 of the bug hunt): a JS error thrown from any handler the engine calls ends the
 * backtest with a runtime error that names the error and the strategy file, whatever the handler; non-Error values
 * thrown stay readable; an async handler is refused at once instead of running after the engine moved on; a managed
 * exception can be caught by the strategy; the live handle count follows what the strategy retains; a sixteen-year
 * daily backtest completes with a bounded handle count.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function run(name, parameters = {}, overrides = {}) {
  const outputDir = path.join(runsRoot, 'bridge', [name, ...Object.values(parameters)].join('-'));
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, parameters, overrides: { 'debug-mode': false, ...overrides } });
  const packets = [];
  const log = [];
  const result = await runBacktest({
    config,
    algorithm: { entry: path.join(fixtures, `${name}.ts`) },
    onLog: (level, message) => log.push(`${level}: ${message}`),
    onPacket: (type, packet) => packets.push({ type, packet }),
  });
  const debug = (pattern) => [...log, ...packets.filter((p) => p.type === 'Debug').map((p) => p.packet?.Message ?? '')].find((l) => pattern.test(l));
  const runtimeError = packets.find((p) => p.type === 'RuntimeError')?.packet ?? null;
  return { ...result, packets, log, debug, runtimeError };
}

const SITES = ['initialize', 'onData', 'universe', 'indicator-updated', 'consolidator', 'scheduled', 'onOrderEvent', 'onSecuritiesChanged', 'onEndOfDay', 'onEndOfAlgorithm'];
// LEAN's own state after the error (what its regression algorithms declare too, e.g. CoarseFineAsyncUniverseRegressionAlgorithm
// is `Running`): an error in initialization never reaches the manager, one thrown inside the data feed (a universe filter) is
// recorded by the synchronizer and the manager ends normally. `hasRuntimeError` is the flag that holds everywhere.
const STATUS = { initialize: 'Running', universe: 'Completed' };

describe('error paths', () => {
  for (const site of SITES) {
    test(`a JS error thrown in ${site} ends the backtest with a runtime error that names the error and the strategy file`, async () => {
      const { summary, runtimeError, resultPath } = await run('ErrorSitesAlgorithm', { 'error-site': site });
      expect(summary.hasRuntimeError, `summary ${JSON.stringify(summary)}`).toBe(true);
      expect(summary.status).toBe(STATUS[site] ?? 'RuntimeError');
      expect(runtimeError, 'a RuntimeError packet').not.toBeNull();
      expect(runtimeError.Message).toContain(`boom from ${site}`);
      // the JS stack with the fixture's file name reaches the user: in the message (initialization) or the stack trace
      expect(`${runtimeError.Message}\n${runtimeError.StackTrace ?? ''}`).toMatch(/ErrorSitesAlgorithm\.ts:\d+/);
      // the result file is still written
      expect(fs.existsSync(resultPath), resultPath).toBe(true);
    }, 180_000);
  }

  test('a thrown string and a thrown plain object stay readable in the runtime error', async () => {
    const str = await run('ErrorSitesAlgorithm', { 'error-site': 'onData', 'error-kind': 'string' });
    expect(str.summary.hasRuntimeError).toBe(true);
    expect(str.runtimeError?.Message).toContain('plain string thrown from onData');
    const obj = await run('ErrorSitesAlgorithm', { 'error-site': 'onData', 'error-kind': 'object' });
    expect(obj.summary.hasRuntimeError).toBe(true);
    expect(obj.runtimeError?.Message).toContain('non-Error value thrown: {"code":42,"site":"onData"}');
  }, 180_000);

  test('a managed exception is an ordinary exception for the strategy: caught, the backtest goes on and completes', async () => {
    const { summary, debug } = await run('ErrorSitesAlgorithm', { 'error-site': 'caught-managed' });
    expect(summary.hasRuntimeError).toBe(false);
    expect(summary.status).toBe('Completed');
    // debug lines carry the algorithm time; the managed message (KeyNotFoundException of the securities collection) is in the JS error
    expect(debug(/caught: /)).toMatch(/caught: .*(not found|was not found|Symbol)/i);
    expect(debug(/caught=\d+ invested=/)).toMatch(/caught=1 invested=true/);
  }, 180_000);

  test('an async handler is refused at the first call, naming the handler, whether its promise resolves or rejects', async () => {
    for (const site of ['none', 'onData']) {
      const { summary, runtimeError } = await run('AsyncHandlerAlgorithm', { 'error-site': site });
      expect(summary.hasRuntimeError, site).toBe(true);
      expect(runtimeError?.Message, site).toMatch(/onData returned a Promise: algorithm handlers run synchronously/);
      expect(runtimeError?.Message, site).toContain("Remove 'async'/'await' from onData");
    }
  }, 180_000);
});

describe('resources', () => {
  test('the live handle count follows what the strategy retains: every bar kept vs a window of 50', async () => {
    const all = await run('RetainedHandlesAlgorithm', { retain: 'all' }, { 'backtest-step-slices': 250 });
    expect(all.summary.status).toBe('Completed');
    expect(all.debug(/seen=/)).toMatch(/seen=1950 retained=1950 volume=\d{6,}/);
    // 1950 retained bars (+ the proxies of the last step not yet swept, + the algorithm's own)
    expect(all.summary.liveHandles).toBeGreaterThanOrEqual(1950);
    expect(all.summary.liveHandles).toBeLessThan(1950 + 1000);

    const window = await run('RetainedHandlesAlgorithm', { retain: 'window' }, { 'backtest-step-slices': 250 });
    expect(window.summary.status).toBe('Completed');
    expect(window.debug(/seen=/)).toMatch(/seen=1950 retained=50 volume=\d{6,}/);
    expect(window.summary.createdProxies).toBe(all.summary.createdProxies);
    expect(window.summary.liveHandles).toBeLessThan(1000);
  }, 300_000);

  test('sixteen years of daily data for five equities: completes, bounded handles, retained state valid', async () => {
    const started = Date.now();
    const { summary, debug, statistics } = await run('LongDailyAlgorithm', {}, { 'backtest-step-slices': 500 });
    const seconds = (Date.now() - started) / 1000;
    expect(summary.status, JSON.stringify(summary)).toBe('Completed');
    expect(summary.hasRuntimeError).toBe(false);
    const end = debug(/slices=\d+ weekly=/);
    expect(end).toMatch(/slices=\d{4} weekly=\d{3} rebalances=\d{3} first=1998-01-02T16:00:00\.000Z orders=\d{2,}/);
    expect(Number(/slices=(\d+)/.exec(end)[1])).toBeGreaterThan(3900);
    expect(Number(/orders=(\d+)/.exec(end)[1])).toBeGreaterThan(20);
    expect(summary.createdProxies).toBeGreaterThan(50_000);
    expect(summary.liveHandles).toBeLessThan(3000);
    expect(statistics?.['Total Orders'] ?? statistics?.['Total Trades']).toBeDefined();
    expect(seconds, `the run took ${seconds}s`).toBeLessThan(300);
  }, 600_000);
});
