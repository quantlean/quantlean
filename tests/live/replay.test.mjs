/**
 * Phase 7 acceptance (PLAN.md §7): the step based live loop on the PaperBrokerage.
 *   1. Parity: the fixture strategy run as a backtest and as a live replay (modules/replay.data.ts pushing the minute bars
 *      of the data folder on a manual clock) produces the same fills (ids, times, quantities, prices, fees), fires its
 *      scheduled events at the same manual clock times and ends with the same cash/fees/holdings/equity.
 *   2. CLI: `quantlean live deploy --brokerage "Paper Trading" --data-provider-live replay -d`, then `live submit-order` and
 *      `live stop` through command files; the algorithm ends with onEndOfAlgorithm.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'replay-project');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const runsRoot = path.join(repoRoot, 'tests', '.runs', 'live');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');

const PARITY_LINE = /^(Fill|Scheduled|End|Purchased) /;

async function runFixture(mode, extra = {}) {
  const outputDir = path.join(runsRoot, `${mode}-${Date.now()}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'ReplayParity', parameters: {},
    overrides: mode === 'live' ? { ...LIVE_ENGINE_DEFAULTS, ...extra } : { ...extra },
  });
  const debug = [];
  const packets = {};
  const result = await runEngineJob({
    config, job: mode, timeoutMs: 10 * 60 * 1000,
    algorithm: { entry: path.join(fixture, 'main.ts'), className: 'ReplayParity', projectDir: fixture },
    live: { dataProvider: 'replay' },
    onPacket: (type, p) => {
      packets[type] = (packets[type] ?? 0) + 1;
      if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, ''));
    },
  });
  return { result, debug, packets, parity: debug.filter((l) => PARITY_LINE.test(l)), outputDir };
}

describe('live replay on the PaperBrokerage', () => {
  let backtest;
  let live;

  beforeAll(async () => {
    [backtest, live] = await Promise.all([runFixture('backtest'), runFixture('live')]);
  }, 10 * 60 * 1000);

  test('both runs complete without runtime errors', () => {
    expect(backtest.result.hasRuntimeError, JSON.stringify(backtest.result)).toBe(false);
    expect(backtest.result.status).toBe('Completed');
    expect(live.result.hasRuntimeError, JSON.stringify({ ...live.result, statistics: undefined })).toBe(false);
    expect(live.result.status).toBe('Completed');
    expect(live.result.steps).toBeGreaterThan(1000);
  });

  test('fills match the backtest: order ids, times, quantities, prices, fees', () => {
    const fills = (r) => r.parity.filter((l) => l.startsWith('Fill '));
    expect(fills(live).length).toBe(11);
    expect(fills(live)).toEqual(fills(backtest));
  });

  test('scheduled events fire at the manual clock times of the backtest, with the same prices', () => {
    const scheduled = (r) => r.parity.filter((l) => l.startsWith('Scheduled '));
    expect(scheduled(live).length).toBe(5);
    expect(scheduled(live)).toEqual(scheduled(backtest));
    expect(scheduled(live)[0]).toMatch(/^Scheduled 2013-10-07T10:00:00\.000Z price=/);
  });

  test('the final portfolio matches: equity, cash, fees, holdings; onEndOfAlgorithm ran in both', () => {
    const end = (r) => r.parity.find((l) => l.startsWith('End '));
    expect(end(live)).toBeDefined();
    expect(end(backtest)).toBeDefined();
    const fields = (l) => Object.fromEntries(l.split(' ').slice(2).map((kv) => kv.split('=')));
    expect(fields(end(live))).toEqual(fields(end(backtest)));
    expect(end(live)).toMatch(/^End 2013-10-11T16:00:00\.000Z /);
  });

  test('the live result handler stored the LEAN status file and sent live packets', () => {
    expect(live.result.statistics?.['Total Orders']).toBe('11');
    expect(live.result.holdings).toBeTruthy();
    expect(live.result.state?.Status).toBe('Completed');
    expect(live.packets.OrderEvent).toBeGreaterThanOrEqual(22);
    expect(live.packets.LiveResult).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(live.outputDir, 'ReplayParity.json'))).toBe(true);
    expect(fs.existsSync(path.join(live.outputDir, 'ReplayParity-log.txt'))).toBe(true);
  });
});

describe('quantlean live deploy / stop (CLI)', () => {
  let workspace;
  let home;
  const env = (extra = {}) => ({ ...process.env, QUANTLEAN_HOME: home, QC_REPLAY_HOLD: '1', ...extra });
  const qc = (args, opts = {}) => {
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: workspace, env: env(opts.env), encoding: 'utf8', timeout: 5 * 60 * 1000 });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (predicate, timeoutMs, what) => {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
      await sleep(200);
    }
  };
  const liveDir = () => {
    const root = path.join(workspace, 'ReplayParity', 'live');
    const names = fs.existsSync(root) ? fs.readdirSync(root).sort() : [];
    return names.length ? path.join(root, names[names.length - 1]) : null;
  };
  const logText = () => { try { return fs.readFileSync(path.join(liveDir(), 'log.txt'), 'utf8'); } catch { return ''; } };

  beforeAll(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-live-'));
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-live-home-'));
    const init = qc(['init']);
    if (init.code !== 0) throw new Error(init.out);
    fs.cpSync(fixture, path.join(workspace, 'ReplayParity'), { recursive: true });
  });
  afterAll(() => {
    // never leave a detached engine behind
    const dir = liveDir();
    if (dir && fs.existsSync(path.join(dir, 'pid'))) { try { process.kill(Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')), 'SIGKILL'); } catch {} }
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('live stop without a deployment is a clear error', () => {
    const r = qc(['live', 'stop', 'ReplayParity']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/no live deployment running/);
  });

  test('deploy -d runs the replay in the background, submit-order and stop go through command files', async () => {
    const deploy = qc(['live', 'deploy', 'ReplayParity', '--brokerage', 'Paper Trading', '--data-provider-live', 'replay', '-d', '--verbose'], { env: { QC_REPLAY_END: '2013-10-08T00:00:00Z' } });
    expect(deploy.code, deploy.out).toBe(0);
    expect(deploy.stdout).toMatch(/Successfully started live trading for 'ReplayParity'/);
    const dir = liveDir();
    expect(dir).toBeTruthy();
    expect(fs.existsSync(path.join(dir, 'pid'))).toBe(true);
    await waitFor(() => /replay: pushed \d+ bar slots over 2 days/.test(logText()), 4 * 60 * 1000, 'the replay to finish pushing');
    expect(logText()).toMatch(/Fill 1 2013-10-07T13:31:00/);

    const order = qc(['live', 'submit-order', 'ReplayParity', '--ticker', 'SPY', '--quantity', '5', '--order-type', 'Market']);
    expect(order.code, order.out + logText().slice(-3000)).toBe(0);
    expect(order.stdout).toMatch(/Successfully executed OrderCommand on 'ReplayParity'/);
    expect(fs.readdirSync(dir).filter((n) => n.startsWith('result-')).length).toBe(1);
    const liquidate = qc(['live', 'liquidate', 'ReplayParity']);
    expect(liquidate.code, liquidate.out + logText().slice(-3000)).toBe(0);
    expect(liquidate.stdout).toMatch(/Successfully executed LiquidateCommand on 'ReplayParity'/);
    const custom = qc(['live', 'command', 'ReplayParity', '--data', '{"$type":"QuantConnect.Commands.AddSecurityCommand, QuantConnect.Common","Symbol":"AAPL","SecurityType":"Equity","Resolution":"Minute","Market":"usa"}']);
    expect(custom.code, custom.out + logText().slice(-3000)).toBe(0);
    expect(custom.stdout).toMatch(/Successfully executed AddSecurityCommand on 'ReplayParity'/);
    // the new subscription reaches the data provider with the next universe selection, i.e. when the clock moves on
    // (every minute on the real clock); the replay holds its manual clock here, so only the acknowledgement is checked

    const stop = qc(['live', 'stop', 'ReplayParity']);
    expect(stop.code, stop.out).toBe(0);
    expect(stop.stdout).toMatch(/Successfully executed QuitCommand on 'ReplayParity'/);
    await waitFor(() => !fs.existsSync(path.join(dir, 'pid')), 60 * 1000, 'the live process to exit');
    const log = logText();
    expect(log).toMatch(/End 2013-10-08T16:00:00\.000Z equity=/); // onEndOfAlgorithm ran at the manual clock time
    // LEAN marks a stopped algorithm Completed once its final results are stored (AlgorithmManager.Run after the loop)
    const detached = fs.readFileSync(path.join(dir, 'detached.log'), 'utf8');
    expect(detached).toMatch(/Live trading of 'ReplayParity' ended \((Stopped|Completed)\)/);
    expect(detached).toMatch(/STATISTICS:: Total Orders/);
    expect(fs.readdirSync(dir).filter((n) => n.startsWith('command-')).length).toBe(0);
    // --verbose (paper flow): step lines with the manual clock engine time and the pushed data, and a final one
    expect(log).toMatch(/live step #\d+: .*engine time 2013-10-0[78] \d{2}:\d{2}:\d{2} \(manual clock\), status Running, data points \d+ \(\+\d+\), pushed \d+ in \d+ call\(s\)/);
    expect(log).toMatch(/live step #\d+ \(final\): (\w+ \d+, )*command \d+/); // the QuitCommand finishes the algorithm inside the command step; a timer step may share the final interval
  }, 6 * 60 * 1000);

  test('logs --live shows the deployment log', () => {
    const r = qc(['logs', '--live', '--project', 'ReplayParity']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/replay: pushed/);
  });
});
