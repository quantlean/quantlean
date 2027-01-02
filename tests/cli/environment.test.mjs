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
    expect(config['data-folder']).toBe(path.join(fs.realpathSync(workspace), 'data') + path.sep); // realpath: macOS links /var to /private/var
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

  test('local-time getters and constructors read the exchange clock under any host time zone (the engine host runs on UTC, ADR-31)', () => {
    // a strategy written the way people write them: getHours(), getDay(), toString(), a local Date constructor. Before round
    // 115 every one of these followed the machine's zone (13:31 in Moscow for the 09:31 bar) and the backtest moved with it
    const dir = path.join(workspace, 'Clock');
    const create = run(['create-project', 'Clock']);
    expect(create.code, create.out).toBe(0);
    fs.writeFileSync(path.join(dir, 'main.ts'), `export class Clock extends QCAlgorithm {
  private spy!: QCSymbol;
  private done = false;
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 8); this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.debug('localCtor ' + new Date(2013, 9, 8, 9, 30).toISOString() + ' isOpen=' + this.securities.get(this.spy).exchange.hours.isOpen(new Date(2013, 9, 8, 9, 30), false));
    this.debug('offset ' + new Date(Date.UTC(2013, 9, 7, 12)).getTimezoneOffset() + ' zone ' + Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  onData(data: Slice): void {
    if (this.done || this.time.getUTCHours() !== 9 || this.time.getUTCMinutes() !== 31) return;
    this.done = true;
    this.debug('local ' + this.time.getDay() + '/' + this.time.getHours() + ':' + this.time.getMinutes() + ' utc ' + this.time.getUTCDay() + '/' + this.time.getUTCHours() + ':' + this.time.getUTCMinutes());
    this.debug('toString ' + this.time.toString());
    if (this.time.getHours() >= 9) this.setHoldings(this.spy, 1); // the rule people write
  }
}
`);
    for (const env of [{ TZ: 'Europe/Moscow' }, { TZ: 'Pacific/Chatham' }, { TZ: 'America/Los_Angeles' }]) {
      const output = path.join(scratch, 'clock', env.TZ.replace(/[^\w.-]/g, '_'));
      const bt = run(['backtest', 'Clock', '--output', output], env);
      expect(bt.code, `${JSON.stringify(env)}: ${bt.out}`).toBe(0);
      const log = fs.readFileSync(path.join(output, 'Clock-log.txt'), 'utf8');
      expect(log, env.TZ).toContain('localCtor 2013-10-08T09:30:00.000Z isOpen=true');
      expect(log, env.TZ).toContain('offset 0 zone UTC');
      expect(log, env.TZ).toContain('local 1/9:31 utc 1/9:31');
      expect(log, env.TZ).toMatch(/toString Mon Oct 07 2013 09:31:00 GMT\+0000/);
      expect(bt.stdout, env.TZ).toMatch(/STATISTICS:: Total Orders\s+1\n/);
    }
  }, 15 * 60 * 1000);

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

// lib/engine/host-paths.mjs: the POSIX view of the Windows file system the wasm runtime works in; pure functions, so the
// translation is checked on every platform, the Windows runner then checks the engine through it
describe('Windows paths for the wasm runtime', async () => {
  const { toRuntimePath, fromRuntimePath, isRuntimePath, isWindowsPath, translateConfig, installRuntimeFs } = await import('../../lib/engine/host-paths.mjs');

  test('drive and UNC paths round-trip; POSIX and relative paths are left alone', () => {
    expect(toRuntimePath('C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\ws\\My Project\\config')).toBe('/C:/Users/RUNNER~1/AppData/Local/Temp/ws/My Project/config');
    expect(toRuntimePath('d:/a/quantlean/Data/')).toBe('/d:/a/quantlean/Data/');
    expect(toRuntimePath('\\\\server\\share\\data\\equity')).toBe('/UNC/server/share/data/equity');
    for (const p of ['/home/user/x', 'relative\\path', '../../../Data/', 'config.json', '', 'C:']) expect(toRuntimePath(p)).toBe(p);
    expect(fromRuntimePath('/C:/Users/x/y.json')).toBe('C:\\Users\\x\\y.json');
    expect(fromRuntimePath('/C:')).toBe('C:');
    expect(fromRuntimePath('/UNC/server/share/x')).toBe('\\\\server\\share\\x');
    for (const p of ['/home/user/x', '/tmp', 'C:\\x', '/UNCLE/x', '/c/x']) expect(fromRuntimePath(p)).toBe(p);
    for (const p of ['C:\\x', 'c:/x', '\\\\s\\x']) { expect(isWindowsPath(p)).toBe(true); expect(fromRuntimePath(toRuntimePath(p))).toBe(p.replace(/\//g, '\\')); }
    expect(isWindowsPath('/C:/x')).toBe(false);
    expect(isRuntimePath('/C:/x')).toBe(true);
    expect(isRuntimePath('/UNC/s/x')).toBe(true);
    expect(isRuntimePath('C:\\x')).toBe(false);
    expect(toRuntimePath(42)).toBe(42);
  });

  test('the runtime spelling after Node win32 normalization (Emscripten PATH.normalize/join on a Windows host) is a runtime path too', () => {
    // mkdir(2) goes through PATH.normalize = path.win32.normalize, which turns '/D:/a/x' into '\\D:\\a\\x' (the storage folder of
    // every engine run failed with EINVAL on the Windows runner until the layer knew this form); open and stat do not normalize
    expect(isRuntimePath('\\D:\\a\\quantlean\\tests\\.runs\\x\\storage')).toBe(true);
    expect(fromRuntimePath('\\D:\\a\\quantlean\\tests\\.runs\\x\\storage')).toBe('D:\\a\\quantlean\\tests\\.runs\\x\\storage');
    expect(fromRuntimePath('\\D:')).toBe('D:');
    expect(fromRuntimePath('\\UNC\\server\\share\\x')).toBe('\\\\server\\share\\x');
    expect(fromRuntimePath('/D:\\a/mixed\\x')).toBe('D:\\a\\mixed\\x');
    // a root-relative Windows path ('\\Users') and a bare backslash are not runtime paths
    for (const p of ['\\Users\\x', '\\', '\\UNCLE\\x']) { expect(isRuntimePath(p)).toBe(false); expect(fromRuntimePath(p)).toBe(p); }
  });

  test('translateConfig rewrites every absolute Windows path in the engine config and nothing else', () => {
    const config = {
      'data-folder': 'D:\\a\\quantlean\\quantlean\\lean\\upstream\\Data\\',
      'results-destination-folder': 'C:\\Users\\me\\ws\\My Project\\backtests\\2026-12-26_14-40-07',
      'algorithm-type-name': 'JsAlgorithm',
      'parameters': '{"ema-fast":"10"}',
      'cache-location': '\\\\nas\\cache',
      'nested': { list: ['E:\\x', 'plain', 3, null, true], 'relative': '..\\..\\Data' },
    };
    const t = translateConfig(config);
    expect(t['data-folder']).toBe('/D:/a/quantlean/quantlean/lean/upstream/Data/');
    expect(t['results-destination-folder']).toBe('/C:/Users/me/ws/My Project/backtests/2026-12-26_14-40-07');
    expect(t['algorithm-type-name']).toBe('JsAlgorithm');
    expect(t['parameters']).toBe('{"ema-fast":"10"}');
    expect(t['cache-location']).toBe('/UNC/nas/cache');
    expect(t.nested).toEqual({ list: ['/E:/x', 'plain', 3, null, true], relative: '..\\..\\Data' });
    expect(config['data-folder']).toMatch(/^D:\\/); // the original is untouched
  });

  test('prepareRuntimeConfig hands Init the translated config as a string and writes no second file (QC_FS_EMULATE_WINDOWS)', async () => {
    const { prepareRuntimeConfig } = await import('../../lib/engine/host-paths.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-runtime-config-'));
    const configPath = path.join(dir, 'config');
    fs.writeFileSync(configPath, JSON.stringify({ 'data-folder': 'D:\\data\\', 'algorithm-type-name': 'X' }));
    const fakeFs = { readFileSync: fs.readFileSync, writeFileSync: fs.writeFileSync };
    expect(prepareRuntimeConfig(fakeFs, {}, configPath)).toEqual([configPath, '']); // not Windows: nothing to translate
    const saved = process.env.QC_FS_EMULATE_WINDOWS;
    process.env.QC_FS_EMULATE_WINDOWS = '1';
    try {
      const [runtimePath, overrides] = prepareRuntimeConfig(fakeFs, {}, configPath);
      expect(runtimePath).toBe(configPath); // a POSIX path is its own runtime spelling
      expect(JSON.parse(overrides)).toEqual({ 'data-folder': '/D:/data/', 'algorithm-type-name': 'X' });
      expect(fs.readdirSync(dir)).toEqual(['config']);
    } finally {
      if (saved === undefined) delete process.env.QC_FS_EMULATE_WINDOWS; else process.env.QC_FS_EMULATE_WINDOWS = saved;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('installRuntimeFs hands Windows paths to fs for runtime paths only, reports cwd the runtime way, and uninstalls', () => {
    const calls = [];
    const fake = {
      lstatSync: (p) => { calls.push(['lstatSync', p]); return { p }; },
      openSync: (p, flags, mode) => { calls.push(['openSync', p, flags, mode]); return 7; },
      renameSync: (a, b) => { calls.push(['renameSync', a, b]); },
      readlinkSync: (p) => { calls.push(['readlinkSync', p]); return 'D:\\target\\file'; },
      writeFileSync: (p, data) => { calls.push(['writeFileSync', p, data]); },
      readSync: (fd) => { calls.push(['readSync', fd]); return 0; },
    };
    const FS = { cwd: () => 'original' };
    const uninstall = installRuntimeFs(fake, FS, () => 'D:\\a\\quantlean\\quantlean');
    expect(installRuntimeFs(fake, FS)).toBe(uninstall); // a second install is a no-op
    expect(fake.lstatSync('/C:/Users/x/config')).toEqual({ p: 'C:\\Users\\x\\config' });
    expect(fake.lstatSync('C:\\already\\windows')).toEqual({ p: 'C:\\already\\windows' });
    expect(fake.lstatSync('/home/user/x')).toEqual({ p: '/home/user/x' });
    expect(fake.openSync('/D:/a/x.zip', 'r', 0o666)).toBe(7);
    fake.renameSync('/D:/a/x.tmp', '/D:/a/x.zip');
    expect(fake.readlinkSync('/D:/a/link')).toBe('/D:/target/file');
    expect(fake.readlinkSync('D:\\a\\link')).toBe('D:\\target\\file'); // a Windows caller gets a Windows answer
    fake.writeFileSync('/C:/out.txt', '/C:/not a path, data'); // only the path argument is translated
    expect(fake.readSync(7)).toBe(0);
    expect(calls).toEqual([
      ['lstatSync', 'C:\\Users\\x\\config'], ['lstatSync', 'C:\\already\\windows'], ['lstatSync', '/home/user/x'],
      ['openSync', 'D:\\a\\x.zip', 'r', 0o666],
      ['renameSync', 'D:\\a\\x.tmp', 'D:\\a\\x.zip'],
      ['readlinkSync', 'D:\\a\\link'], ['readlinkSync', 'D:\\a\\link'],
      ['writeFileSync', 'C:\\out.txt', '/C:/not a path, data'],
      ['readSync', 7],
    ]);
    expect(FS.cwd()).toBe('/D:/a/quantlean/quantlean');
    uninstall();
    expect(FS.cwd()).toBe('original');
    expect(fake.lstatSync('/C:/Users/x/config')).toEqual({ p: '/C:/Users/x/config' });
  });
});
