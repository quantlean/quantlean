/**
 * The CLI in unusual environments: a workspace and a project whose paths hold spaces and non-ASCII letters, the backtest
 * under several time zones and a non-English locale (the results must not depend on the host clock or culture), the bin
 * shims npm would create on Windows (.cmd/.ps1) and the POSIX link. Runs the real engine (needs the wasm runtime).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { linkBin } from '../../lib/cli/commands/init.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const tsc = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');

// Latin letters with diacritics, CJK, a space and parentheses: what a user's folder may be called
const WORKSPACE_NAME = 'quantlean ws (Übung 工作区)';
const PROJECT_NAME = 'Mein Projekt – Stratégie 1';

let scratch, workspace, home;
const run = (args, extraEnv = {}, cwd = workspace) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd, env: { ...process.env, QUANTLEAN_HOME: home, ...extraEnv }, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-env-'));
  workspace = path.join(scratch, WORKSPACE_NAME);
  home = path.join(scratch, 'home dir');
  fs.mkdirSync(workspace); fs.mkdirSync(home);
});
afterAll(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

/** the artifacts of a backtest run that must not depend on the environment */
function artifacts(runDir) {
  const name = fs.readdirSync(runDir).find((f) => f.endsWith('-summary.json')).replace('-summary.json', '');
  const result = JSON.parse(fs.readFileSync(path.join(runDir, `${name}.json`), 'utf8'));
  // the CLI log: a wall-clock stamp, then the engine's trace lines (paths, durations) and the algorithm's own lines
  const log = fs.readFileSync(path.join(runDir, 'log.txt'), 'utf8').split('\n')
    .filter((l) => l && !/ trace:: /.test(l) && !/Launching analysis for|completed in [\d.,]+ seconds|retrieved from: /.test(l))
    .map((l) => l.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d /, ''));
  return {
    algorithmLog: fs.readFileSync(path.join(runDir, `${name}-log.txt`), 'utf8').split('\n').filter((l) => l && !/Launching analysis for|completed in [\d.,]+ seconds/.test(l)),
    statistics: result.statistics,
    runtimeStatistics: result.runtimeStatistics,
    orders: result.orders,
    orderEvents: JSON.parse(fs.readFileSync(path.join(runDir, `${name}-order-events.json`), 'utf8')),
    equity: result.charts['Strategy Equity']?.series?.Equity?.values,
    log,
  };
}

describe('CLI environment matrix', () => {
  test('init and create-project in paths with spaces and non-ASCII letters; the project type-checks and backtests', () => {
    const init = run(['init', '--verbose']);
    expect(init.code, init.out).toBe(0);
    expect(fs.realpathSync(path.join(workspace, 'node_modules', 'quantlean'))).toBe(fs.realpathSync(repoRoot));
    const create = run(['create-project', PROJECT_NAME]);
    expect(create.code, create.out).toBe(0);
    const dir = path.join(workspace, PROJECT_NAME);
    expect(fs.existsSync(path.join(dir, 'main.ts'))).toBe(true);
    const t = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: dir, encoding: 'utf8' });
    expect(t.status, t.stdout + t.stderr).toBe(0);
    const bt = run(['backtest', PROJECT_NAME, '--backtest-name', 'baseline']);
    expect(bt.code, bt.out).toBe(0);
    expect(bt.stdout).toMatch(/STATISTICS:: Total Orders\s+1\n/);
    expect(bt.stdout).toMatch(/STATISTICS:: End Equity\s+101691\.92\n/);
    const runs = fs.readdirSync(path.join(dir, 'backtests'));
    expect(runs).toHaveLength(1);
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'backtests', runs[0], 'config'), 'utf8'));
    expect(config['data-folder']).toBe(path.join(workspace, 'data') + path.sep);
    // logs finds the run through the same path
    const logs = run(['logs', '--project', PROJECT_NAME]);
    expect(logs.code, logs.out).toBe(0);
    expect(logs.stdout).toMatch(/Launching analysis for/);
  }, 10 * 60 * 1000);

  test('--output into a folder with spaces and non-ASCII letters', () => {
    const output = path.join(scratch, 'résultats (1)', 'run');
    const bt = run(['backtest', PROJECT_NAME, '--output', output]);
    expect(bt.code, bt.out).toBe(0);
    expect(fs.existsSync(path.join(output, 'log.txt'))).toBe(true);
    expect(fs.readdirSync(output).some((f) => f.endsWith('-summary.json'))).toBe(true);
  }, 10 * 60 * 1000);

  test('the results do not depend on the host time zone or locale', () => {
    const dir = path.join(workspace, PROJECT_NAME);
    const baselineRun = fs.readdirSync(path.join(dir, 'backtests')).sort()[0];
    const baseline = artifacts(path.join(dir, 'backtests', baselineRun));
    expect(baseline.orders && Object.keys(baseline.orders).length).toBe(1);
    expect(baseline.equity?.length).toBeGreaterThan(5);
    const environments = [
      { TZ: 'Pacific/Chatham' },                      // +12:45 / +13:45: an offset with minutes
      { TZ: 'America/New_York' },                     // the exchange's own zone
      { TZ: 'Asia/Kolkata', LANG: 'hi_IN.UTF-8' },    // +05:30
      { TZ: 'Europe/Berlin', LC_ALL: 'de_DE.UTF-8', LANG: 'de_DE.UTF-8' }, // a decimal comma culture
      { TZ: 'UTC', LC_ALL: 'tr_TR.UTF-8', LANG: 'tr_TR.UTF-8' },           // the Turkish i: a classic case-mapping trap
    ];
    for (const env of environments) {
      const output = path.join(scratch, 'tz', Object.values(env).join('_').replace(/[^\w.-]/g, '_'));
      const bt = run(['backtest', PROJECT_NAME, '--output', output], env);
      expect(bt.code, `${JSON.stringify(env)}: ${bt.out}`).toBe(0);
      expect(bt.stdout, JSON.stringify(env)).toMatch(/STATISTICS:: End Equity\s+101691\.92\n/);
      const run_ = artifacts(output);
      for (const key of ['statistics', 'runtimeStatistics', 'orders', 'orderEvents', 'equity', 'log', 'algorithmLog']) {
        expect(run_[key], `${JSON.stringify(env)}: ${key}`).toEqual(baseline[key]);
      }
    }
  }, 20 * 60 * 1000);

  test('the bin shims: .cmd and .ps1 on Windows, a relative symlink elsewhere; idempotent', () => {
    const ws = path.join(scratch, 'shims ws');
    fs.mkdirSync(path.join(ws, 'node_modules', 'quantlean', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'node_modules', 'quantlean', 'bin', 'quantlean.mjs'), '#!/usr/bin/env node\nconsole.log("ok")\n');
    expect(linkBin(ws, 'win32')).toBe(true);
    const cmd = fs.readFileSync(path.join(ws, 'node_modules', '.bin', 'quantlean.cmd'), 'utf8');
    expect(cmd).toMatch(/^@ECHO off\r\nnode "%~dp0\\\.\.\\quantlean\\bin\\quantlean\.mjs" %\*\r\n$/);
    const ps1 = fs.readFileSync(path.join(ws, 'node_modules', '.bin', 'quantlean.ps1'), 'utf8');
    expect(ps1).toContain('& node "$PSScriptRoot/../quantlean/bin/quantlean.mjs" $args');
    expect(ps1).toContain('exit $LASTEXITCODE');
    expect(linkBin(ws, 'win32')).toBe(true);
    if (process.platform !== 'win32') {
      expect(linkBin(ws, 'linux')).toBe(true);
      const link = path.join(ws, 'node_modules', '.bin', 'quantlean');
      expect(fs.readlinkSync(link)).toBe(path.join('..', 'quantlean', 'bin', 'quantlean.mjs'));
      expect(linkBin(ws, 'linux')).toBe(true); // the existing link is kept
      expect(fs.readlinkSync(link)).toBe(path.join('..', 'quantlean', 'bin', 'quantlean.mjs'));
      const r = spawnSync(link, [], { encoding: 'utf8' });
      expect(r.stdout.trim()).toBe('ok');
    }
  });
});
