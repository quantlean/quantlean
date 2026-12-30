/**
 * `quantlean optimize` end to end: a grid over the `period` parameter of the ParamSma fixture on the sample data, the
 * lean-cli output layout (optimizations/<ts>/optimizer-config.json, log.txt, <backtestId>/<backtestId>.json), the
 * estimate and the argument validation.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { startApiServer } from '../strategies/helpers/api-server.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const fixture = path.join(repoRoot, 'tests', 'cli', 'fixtures', 'param-sma');

let workspace;
let home;
let apiServer;
const qc = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: { ...process.env, QUANTLEAN_HOME: home }, encoding: 'utf8', timeout: 15 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

beforeAll(async () => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-opt-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
  expect(qc(['init', '--language', 'typescript']).code).toBe(0);
  fs.cpSync(fixture, path.join(workspace, 'ParamSma'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'tests', 'cli', 'fixtures', 'cached-opt'), path.join(workspace, 'CachedOpt'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'tests', 'cli', 'fixtures', 'remote-opt'), path.join(workspace, 'RemoteOpt'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'tests', 'cli', 'fixtures', 'hang-opt'), path.join(workspace, 'HangOpt'), { recursive: true });
  apiServer = await startApiServer();
  process.env.QC_TEST_API_BASE = apiServer.base;
});
afterAll(() => {
  apiServer?.close();
  delete process.env.QC_TEST_API_BASE;
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('quantlean optimize', () => {
  test('argument validation: --strategy needs --target/--target-direction/--parameter; non interactive without a config', () => {
    const r = qc(['optimize', 'ParamSma', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/--target-direction/);
    const r2 = qc(['optimize', 'ParamSma']);
    expect(r2.code).toBe(1);
    expect(r2.stderr).toMatch(/Not a terminal/);
    const r3 = qc(['optimize', 'ParamSma', '--optimizer-config', 'x.json', '--strategy', 'Grid Search']);
    expect(r3.stderr).toMatch(/mutually exclusive/);
  });

  test('--estimate counts the grid without running it', () => {
    const r = qc(['optimize', 'ParamSma', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio', '--target-direction', 'max', '--parameter', 'period', '10', '50', '10', '--parameter', 'exit', '0.001', '0.003', '0.001', '--estimate']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Total backtests: 15/);
    expect(fs.existsSync(path.join(workspace, 'ParamSma', 'optimizations'))).toBe(false);
  });

  test('grid search over period: optimizer-config.json, per backtest folders, optimal parameters and the log format of LEAN', () => {
    const r = qc(['optimize', 'ParamSma', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio', '--target-direction', 'max', '--parameter', 'period', '20', '60', '20', '--constraint', 'Total Orders > 0', '--max-concurrent-backtests', '2']);
    expect(r.code, r.out).toBe(0);
    const optimizations = path.join(workspace, 'ParamSma', 'optimizations');
    const runs = fs.readdirSync(optimizations);
    expect(runs).toHaveLength(1);
    const outputDir = path.join(optimizations, runs[0]);
    const config = JSON.parse(fs.readFileSync(path.join(outputDir, 'optimizer-config.json'), 'utf8'));
    expect(config['optimization-strategy']).toBe('QuantConnect.Optimizer.Strategies.GridSearchOptimizationStrategy');
    expect(config.parameters).toEqual([{ name: 'period', min: 20, max: 60, step: 20 }]);
    expect(config.constraints).toEqual([{ target: 'Statistics.Total Orders', operator: 'greater', 'target-value': 0 }]);
    expect(config['maximum-concurrent-backtests']).toBe(2);
    const log = fs.readFileSync(path.join(outputDir, 'log.txt'), 'utf8');
    const match = log.match(/ParameterSet: \(([^)]+)\) backtestId '([^']+)'/);
    expect(match, log).toBeTruthy();
    const [, optimalParameters, optimalId] = match;
    expect(optimalParameters).toMatch(/^period:(20|40|60)$/);
    const backtestDirs = fs.readdirSync(outputDir).filter((n) => fs.statSync(path.join(outputDir, n)).isDirectory());
    expect(backtestDirs).toHaveLength(3);
    for (const id of backtestDirs) {
      expect(fs.existsSync(path.join(outputDir, id, `${id}.json`)), id).toBe(true);
      expect(fs.readFileSync(path.join(outputDir, id, 'log.txt'), 'utf8')).toMatch(/period=(20|40|60) exit=0\.001/);
    }
    const optimal = JSON.parse(fs.readFileSync(path.join(outputDir, optimalId, `${optimalId}.json`), 'utf8'));
    expect(Number(optimal.statistics['Total Orders'])).toBeGreaterThan(0);
    // the three backtests differ (the parameter reached the strategy)
    const sharpes = backtestDirs.map((id) => JSON.parse(fs.readFileSync(path.join(outputDir, id, `${id}.json`), 'utf8')).statistics['Sharpe Ratio']);
    expect(new Set(sharpes).size).toBeGreaterThan(1);
    const best = Math.max(...sharpes.map(Number));
    expect(Number(optimal.statistics['Sharpe Ratio'])).toBe(best);
    expect(r.stdout).toMatch(new RegExp(`Optimal parameters: ${optimalParameters.replace(':', ': ')}`));
    expect(r.stdout).toMatch(/STATISTICS:: Sharpe Ratio/);
    expect(r.stdout).toMatch(/Backtests: 3 completed, 0 failed/);
    expect(r.stdout).toMatch(/Successfully optimized 'ParamSma'/);
    // logs --optimization finds it
    const logs = qc(['logs', '--optimization', '--project', 'ParamSma']);
    expect(logs.code, logs.out).toBe(0);
    expect(logs.stdout).toMatch(/Optimization has ended/);
  });

  test('--optimizer-config file (Euler search with a target value) and a failing constraint leaves no solution', () => {
    const configFile = path.join(workspace, 'opt.json');
    fs.writeFileSync(configFile, JSON.stringify({
      'algorithm-type-name': 'ignored',
      'optimization-strategy': 'QuantConnect.Optimizer.Strategies.EulerSearchOptimizationStrategy',
      'optimization-strategy-settings': { $type: 'QuantConnect.Optimizer.Strategies.StepBaseOptimizationStrategySettings, QuantConnect.Optimizer', 'default-segment-amount': 2 },
      'optimization-criterion': { target: 'Statistics.Sharpe Ratio', extremum: 'max', 'target-value': 1000 },
      constraints: [{ target: 'Total Orders', operator: 'greater', 'target-value': 100000 }],
      parameters: [{ name: 'period', min: 20, max: 40, step: 20, 'min-step': 20 }],
      'maximum-concurrent-backtests': 2,
    }));
    const r = qc(['optimize', 'ParamSma', '--optimizer-config', configFile, '--output', path.join(workspace, 'opt-out')]);
    expect(r.code, r.out).toBe(1);
    expect(r.stderr).toMatch(/No backtest met the constraints/);
    const config = JSON.parse(fs.readFileSync(path.join(workspace, 'opt-out', 'optimizer-config.json'), 'utf8'));
    expect(config['algorithm-type-name']).toBeUndefined();
    expect(fs.readFileSync(path.join(workspace, 'opt-out', 'log.txt'), 'utf8')).toMatch(/Result was not reached/);
  });
  test('parallel backtests share the object store: forty cached API reads a day, eight backtests four at a time, every read answered', async () => {
    // each backtest keeps a CachedHttp cache in the workspace's object store (storage/http-cache); the first four run at once
    // and fetch the 200 keys each, the next four find them on disk; an answer lost between the HTTP helper and the engine
    // (round 72) showed up here as a bad read and a runtime error
    await apiServer.reset();
    const r = qc(['optimize', 'CachedOpt', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio', '--target-direction', 'max', '--parameter', 'period', '5', '40', '5', '--max-concurrent-backtests', '4']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toMatch(/runtime error|Error::/);
    const outputDir = path.join(workspace, 'CachedOpt', 'optimizations', fs.readdirSync(path.join(workspace, 'CachedOpt', 'optimizations')).sort().at(-1));
    const ends = fs.readdirSync(outputDir).filter((n) => fs.statSync(path.join(outputDir, n)).isDirectory())
      .map((n) => /end reads=\S+ bad=\S+ requests=\S+ hits=\S+ keys=\S+/.exec(fs.readFileSync(path.join(outputDir, n, 'log.txt'), 'utf8'))?.[0]);
    expect(ends.length).toBe(8);
    expect(ends.every((e) => /^end reads=200 bad=0 requests=(0|200) hits=(200|0) keys=200$/.test(e)), ends.join('\n')).toBe(true);
    expect(ends.filter((e) => e.includes('requests=0 hits=200')).length).toBeGreaterThanOrEqual(4); // the second wave read the first wave's cache
    const stats = await apiServer.stats();
    const requests = Object.entries(stats.paths).filter(([k]) => k !== '*').reduce((n, [, v]) => n + v, 0);
    expect(Object.keys(stats.paths).filter((k) => k !== '*').length).toBe(200);
    expect(requests).toBeLessThanOrEqual(800); // at most the first wave fetching everything
    expect(fs.readdirSync(path.join(workspace, 'storage', 'http-cache')).length).toBe(200); // and no temporary file of the atomic writes left behind
  }, 10 * 60 * 1000);
  test('parallel backtests share the remote file cache: a 30,000-row remote file and a dated one per day, every backtest parses every row', async () => {
    // LEAN caches a RemoteFile source under <cache-location>/remote-files, one folder for the workspace; the first wave of
    // four downloads and writes the same files at once (now to a temporary name moved into place), the second wave reads them
    await apiServer.reset();
    const r = qc(['optimize', 'RemoteOpt', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio', '--target-direction', 'max', '--parameter', 'period', '5', '40', '5', '--max-concurrent-backtests', '4']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toMatch(/runtime error|Error::/);
    const outputDir = path.join(workspace, 'RemoteOpt', 'optimizations', fs.readdirSync(path.join(workspace, 'RemoteOpt', 'optimizations')).sort().at(-1));
    const ends = fs.readdirSync(outputDir).filter((n) => fs.statSync(path.join(outputDir, n)).isDirectory())
      .map((n) => /end parsedBig=\S+ bigPoints=\S+ parsedDaily=\S+ dailyPoints=\S+/.exec(fs.readFileSync(path.join(outputDir, n, 'log.txt'), 'utf8'))?.[0]);
    expect(ends.length).toBe(8);
    // every backtest parsed the same rows of the big file (up to the end date) and every dated file; the points received are
    // the rows inside the five days
    for (const e of ends) expect(e).toMatch(/^end parsedBig=\d+ bigPoints=5 parsedDaily=5 dailyPoints=5$/);
    expect(new Set(ends).size).toBe(1);
    expect(Number(/parsedBig=(\d+)/.exec(ends[0])[1])).toBe(8686); // the rows from 1990-01-01 to the end date: the reader stops there
    const stats = await apiServer.stats();
    expect(stats.paths['/big.csv?rows=30000']).toBeLessThanOrEqual(4); // fetched by the first wave at most, never by the second
    expect(Object.keys(stats.paths).filter((k) => k.startsWith('/daily.csv?date=')).length).toBe(5);
    expect(fs.readdirSync(path.join(workspace, 'storage', 'cache', 'remote-files')).filter((f) => f.endsWith('.csv')).length).toBe(6);
    expect(fs.readdirSync(path.join(workspace, 'storage', 'cache', 'remote-files')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  }, 10 * 60 * 1000);
});

describe('quantlean optimize: a backtest that never returns', () => {
  test('the step limit of lean.json ends the hanging backtest, the optimizer counts it as failed and finishes', () => {
    // LEAN's isolator does not run in wasm: algorithm-manager-time-loop-maximum (minutes) is enforced by the host of each backtest
    const leanJson = path.join(workspace, 'lean.json');
    const original = fs.readFileSync(leanJson, 'utf8');
    fs.writeFileSync(leanJson, original.replace(/^\{/, '{\n  "algorithm-manager-time-loop-maximum": 0.05,'));
    try {
      const r = qc(['optimize', 'HangOpt', '--strategy', 'Grid Search', '--target', 'Sharpe Ratio', '--target-direction', 'max', '--parameter', 'hang', '0', '1', '1']);
      expect(r.code, r.out).toBe(0);
      expect(r.stdout).toMatch(/Backtests: 1 completed, 1 failed/);
      expect(r.out).toMatch(/did not return to its event loop/);
    } finally {
      fs.writeFileSync(leanJson, original);
    }
  }, 10 * 60 * 1000);
});
