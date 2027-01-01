/**
 * End to end: the phase 5 acceptance scenario `quantlean init && quantlean create-project T && quantlean backtest T` in an empty
 * directory, plus logs/config/delete-project and the inspector debug mode. Runs the real engine (needs the wasm runtime).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const tsc = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'); // through node: node_modules/.bin/tsc is a shell script (a .cmd on Windows)

let workspace;
let home;
const env = () => ({ ...process.env, QUANTLEAN_HOME: home });
const qc = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: env(), encoding: 'utf8', timeout: 10 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-ws-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
});
afterAll(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('quantlean CLI', () => {
  test('commands need a workspace: a clear error without lean.json', () => {
    const r = qc(['create-project', 'X']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/requires a Lean configuration file.*quantlean init/);
  });

  test('init scaffolds lean.json, data/ with the sample data and the typings link', () => {
    const r = qc(['init', '--verbose']);
    expect(r.code, r.out).toBe(0);
    // --verbose: one Debug line per step (lean.json written, sample data copied, storage created, typings link)
    expect(r.stdout).toMatch(/^Debug: Wrote .*lean\.json from the template/m);
    expect(r.stdout).toMatch(/^Debug: Copied \d+ sample data file\(s\)/m);
    expect(r.stdout).toMatch(/^Debug: Typings link node_modules\/quantlean .*: linked$/m);
    expect(fs.existsSync(path.join(workspace, 'lean.json'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'data', 'market-hours', 'market-hours.json'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'data', 'alternative', 'interest-rate', 'usa', 'interest-rate.csv'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'data', 'equity', 'usa', 'minute', 'spy', '20131007_trade.zip'))).toBe(true);
    expect(fs.realpathSync(path.join(workspace, 'node_modules', 'quantlean'))).toBe(fs.realpathSync(repoRoot));
    // npx treats the linked package as installed and runs node_modules/.bin/quantlean: without it, "sh: quantlean: command not found"
    const bin = path.join(workspace, 'node_modules', '.bin', process.platform === 'win32' ? 'quantlean.cmd' : 'quantlean');
    expect(fs.existsSync(bin), bin).toBe(true);
    const viaBin = spawnSync(bin, ['--help'], { cwd: workspace, encoding: 'utf8', shell: process.platform === 'win32' });
    expect(viaBin.status, viaBin.stderr).toBe(0);
    expect(viaBin.stdout).toMatch(/create-project/);
    expect(qc(['init']).stderr).toMatch(/already exists/);
  });

  test('create-project writes main.ts, config.json, research.ts, tsconfig.json, .vscode/launch.json; the project type-checks', () => {
    const r = qc(['create-project', 'My Project']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/class MyProject/);
    const dir = path.join(workspace, 'My Project');
    for (const f of ['main.ts', 'config.json', 'research.ts', 'tsconfig.json', '.vscode/launch.json']) expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    expect(config['algorithm-language']).toBe('TypeScript');
    expect(config.parameters).toEqual({});
    expect(typeof config['local-id']).toBe('number');
    expect(fs.readFileSync(path.join(dir, 'main.ts'), 'utf8')).toMatch(/^export class MyProject extends QCAlgorithm/m);
    expect(fs.readFileSync(path.join(dir, 'main.ts'), 'utf8')).not.toMatch(/^import /m);
    expect(qc(['create-project', 'My Project']).stderr).toMatch(/already exists/);
    const t = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json'], { cwd: dir, encoding: 'utf8' });
    expect(t.status, t.stdout + t.stderr).toBe(0);
  });

  test('create-project --verbose lists the files written and the class name; nothing extra without the flag', () => {
    const v = qc(['create-project', 'Verbose Demo', '--verbose']);
    expect(v.code, v.out).toBe(0);
    expect(v.stdout).toMatch(/^Debug: Using the Lean configuration file .*lean\.json/m);
    expect(v.stdout).toMatch(/^Debug: Wrote .*Verbose Demo[\\/]main\.ts \(\d+ bytes\)/m);
    expect(v.stdout).toMatch(/^Debug: Class name derived from 'Verbose Demo': VerboseDemo$/m);
    expect(v.stdout).toMatch(/^Debug: Typings link node_modules\/quantlean in the workspace: exists$/m);
    const q = qc(['delete-project', 'Verbose Demo', '--verbose']);
    expect(q.stdout).toMatch(/^Debug: Deleting .*Verbose Demo \(\d+ file\(s\), config\.json found\)/m);
    expect(qc(['create-project', 'Quiet Demo']).stdout).not.toMatch(/Debug:/);
  });

  test('project-create alias and nested paths', () => {
    const r = qc(['project-create', 'nested/Deep Project']);
    expect(r.code, r.out).toBe(0);
    expect(fs.existsSync(path.join(workspace, 'nested', 'Deep Project', 'main.ts'))).toBe(true);
  });

  test('backtest runs the starter project: LEAN result files in PROJECT/backtests/<timestamp>, statistics printed, debug lines shown', () => {
    const r = qc(['backtest', 'My Project', '--backtest-name', 'first', '--parameter', 'ema-fast', '10', '--parameter', 'ema-slow', '20']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Purchased Stock/);
    expect(r.stdout).toMatch(/STATISTICS:: Total Orders\s+1\n/);
    expect(r.stdout).toMatch(/STATISTICS:: End Equity\s+101691\.92\n/);
    expect(r.stdout).toMatch(/Successfully ran 'My Project' in the backtesting environment/);
    const runs = fs.readdirSync(path.join(workspace, 'My Project', 'backtests'));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
    const runDir = path.join(workspace, 'My Project', 'backtests', runs[0]);
    for (const f of ['MyProject.json', 'MyProject-order-events.json', 'MyProject-summary.json', 'log.txt', 'config']) expect(fs.existsSync(path.join(runDir, f)), f).toBe(true);
    // the data monitor's report (LEAN writes it at exit; in the single-threaded runtime the monitor has no rate thread,
    // and its exit used to return before generating the report: found by DataMonitorTests of the NUnit suite)
    const files = fs.readdirSync(runDir);
    expect(files.some((f) => /^data-monitor-report-.*\.json$/.test(f)), `data monitor report among ${files.join(', ')}`).toBe(true);
    expect(files.some((f) => /^failed-data-requests-.*\.txt$/.test(f)), `failed data requests file among ${files.join(', ')}`).toBe(true);
    const config = JSON.parse(fs.readFileSync(path.join(runDir, 'config'), 'utf8'));
    expect(config['backtest-name']).toBe('first');
    expect(JSON.parse(config.parameters)).toEqual({ 'ema-fast': '10', 'ema-slow': '20' });
    // the CLI resolves the workspace through realpath (macOS: /var/folders is a link to /private/var/folders)
    expect(config['data-folder']).toBe(path.join(fs.realpathSync(workspace), 'data') + path.sep);
    const result = JSON.parse(fs.readFileSync(path.join(runDir, 'MyProject.json'), 'utf8'));
    expect(result.statistics['Total Orders']).toBe('1');
    expect(fs.readFileSync(path.join(runDir, 'log.txt'), 'utf8')).toMatch(/Launching analysis for MyProject/);
  });

  test('backtest --verbose prints step lines (algorithm time, progress, equity, orders) and a final one', () => {
    const r = qc(['backtest', 'My Project', '--verbose']);
    expect(r.code, r.out).toBe(0);
    const steps = r.stdout.split('\n').filter((l) => /Backtest step/.test(l));
    expect(steps.length, r.stdout).toBeGreaterThanOrEqual(2);
    expect(steps[0]).toMatch(/Backtest step: algorithm time 2013-10-\d{2} \d{2}:\d{2}:\d{2}, \d+% of 2013-10-07\.\.2013-10-11, equity [\d.]+, orders \d+, securities 1, loop iterations \d+, elapsed [\d.]+ s/);
    expect(steps[steps.length - 1]).toMatch(/Backtest step \(final\): algorithm time 2013-10-1\d \d{2}:\d{2}:\d{2}, 100% of/);
    // the bridge side: engine steps, gc runs and released handles, with a final line (docs/09-live.md, ADR-25)
    const sweeps = r.stdout.split('\n').filter((l) => /bridge sweep/.test(l));
    expect(sweeps.length, r.stdout).toBeGreaterThanOrEqual(1);
    expect(sweeps[sweeps.length - 1]).toMatch(/bridge sweep \(final\): \d+ engine step\(s\), \d+ gc run\(s\) released \d+ handle\(s\) in \d+ ms; proxies created \d+, live \d+; slices \d+, elapsed [\d.]+ s/);
    expect(r.stdout).toMatch(/STATISTICS:: Total Orders\s+1\n/);
    expect(r.stdout).toMatch(/Debug: engine runtime \S+ \((aot|interpreter), built \d{4}-\d{2}-\d{2}T|no build\.json/);
  });

  test('round 113: the console filter of the log: an error line (the loader\'s shadowed-field warning) reaches stderr without --verbose, the host\'s own trace lines stdout, the engine\'s trace lines only with --verbose', () => {
    expect(qc(['create-project', 'Shadow']).code).toBe(0);
    fs.writeFileSync(path.join(workspace, 'Shadow', 'main.ts'), `export class Shadow extends QCAlgorithm {
  // @ts-expect-error a field named like the sma() helper: the loader does not type-check, and says so in the log and on stderr
  private sma!: SimpleMovingAverage;
  initialize(): void { this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 7); this.setCash(100000); this.addEquity('SPY', Resolution.Hour); }
}
`);
    const plain = qc(['backtest', 'Shadow']);
    expect(plain.code, plain.out).toBe(0);
    // the loader's warning is an Error-level line of the host: stderr, with or without --verbose (#54 fixed the exact comparison that let none through)
    expect(plain.stderr).toMatch(/ Error:: quantlean: the field 'sma' of Shadow \(main\.ts\) hides the QCAlgorithm method sma\(\)/);
    // the engine's own trace lines ('trace', lower case) stay in log.txt without --verbose; the host's 'Trace' lines are always printed (docs/09)
    expect(plain.stdout).not.toMatch(/ trace:: /);
    expect(plain.stdout).toMatch(/Successfully ran 'Shadow'/);
    const verbose = qc(['backtest', 'Shadow', '--verbose']);
    expect(verbose.code, verbose.out).toBe(0);
    expect(verbose.stderr).toMatch(/ Error:: quantlean: the field 'sma' of Shadow/);
    expect(verbose.stdout).toMatch(/ trace:: Engine\.Main\(\)|trace:: .*Initialize/);
    const runs = fs.readdirSync(path.join(workspace, 'Shadow', 'backtests'));
    expect(fs.readFileSync(path.join(workspace, 'Shadow', 'backtests', runs[0], 'log.txt'), 'utf8')).toMatch(/Error:: quantlean: the field 'sma' of Shadow/);
  });

  test('backtest accepts a file path and --output; a strategy error ends with exit code 1 and the message', () => {
    const dir = path.join(workspace, 'Broken');
    qc(['create-project', 'Broken']);
    fs.writeFileSync(path.join(dir, 'main.ts'), `export class Broken extends QCAlgorithm {
  initialize(): void { this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 8); this.addEquity('SPY', Resolution.Minute); }
  onData(data: Slice): void { throw new Error('kaboom from TS'); }
}\n`);
    const out = path.join(workspace, 'custom-out');
    const r = qc(['backtest', path.join(dir, 'main.ts'), '--output', out]);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/kaboom from TS/);
    expect(fs.existsSync(path.join(out, 'log.txt'))).toBe(true);
  });

  test('a TypeScript compile error names the file and line', () => {
    const dir = path.join(workspace, 'Syntax');
    qc(['create-project', 'Syntax']);
    fs.writeFileSync(path.join(dir, 'main.ts'), `export class Syntax extends QCAlgorithm {\n  initialize(): void { const x: = 1; }\n}\n`);
    const r = qc(['backtest', 'Syntax']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/main\.ts.*\(2:/);
  });

  test('logs shows the latest backtest log (whole workspace, and per project)', () => {
    const r = qc(['logs']);
    expect(r.code, r.out).toBe(0);
    // the newest run in the workspace is the failed 'Syntax' compile: its log.txt holds the engine trace and the error
    expect(r.stdout).toMatch(/trace:: Using .*Syntax[\\/]backtests/);
    expect(r.stdout).toMatch(/Error: .*main\.ts/);
    const p = qc(['logs', '--backtest', '--project', 'My Project']);
    expect(p.stdout).toMatch(/Launching analysis for MyProject/);
    expect(p.stdout).not.toMatch(/^Debug:/m);
    // --verbose: which projects were scanned, which run was chosen and the log file read
    const v = qc(['logs', '--verbose']);
    expect(v.stdout).toMatch(/^Debug: .*My Project: latest backtest [\d_-]+$/m);
    expect(v.stdout).toMatch(/^Debug: \d+ project\(s\) scanned, \d+ with runs; newest by timestamp: .*Syntax[\\/]backtests/m);
    expect(v.stdout).toMatch(/^Debug: Reading .*log\.txt \(\d+ bytes\)$/m);
    const pv = qc(['logs', '--project', 'My Project', '--verbose']);
    expect(pv.stdout).toMatch(/^Debug: Project 'My Project' resolved to .*: latest run .*backtests/m);
    expect(qc(['logs', '--live']).stderr).toMatch(/Could not find a recent live/);
  });

  test('default-output-folder: logs and report read the runs where backtest wrote them, and the report knows the project', () => {
    // `quantlean config set default-output-folder DIR` moves the runs to DIR/<project>/backtests; the readers used to look under
    // the project only, so `logs` found no log, `report` no backtest ("No output backtests directories were found") and the
    // live commands no deployment to stop
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-out-'));
    expect(qc(['config', 'set', 'default-output-folder', out]).code).toBe(0);
    try {
      const r = qc(['backtest', 'My Project']);
      expect(r.code, r.out).toBe(0);
      const runs = fs.readdirSync(path.join(out, 'My Project', 'backtests'));
      expect(runs.length).toBe(1);
      expect(fs.existsSync(path.join(out, 'My Project', 'backtests', runs[0], 'MyProject.json'))).toBe(true);
      const perProject = qc(['logs', '--backtest', '--project', 'My Project', '--verbose']);
      expect(perProject.code, perProject.out).toBe(0);
      expect(perProject.stdout).toMatch(new RegExp(`latest run .*${runs[0].replace(/[-_]/g, '[-_]')}`));
      expect(perProject.stdout).toMatch(/Launching analysis for MyProject/);
      const all = qc(['logs', '--verbose']);
      expect(all.code, all.out).toBe(0);
      expect(all.stdout).toMatch(new RegExp(`newest by timestamp: .*${runs[0].replace(/[-_]/g, '[-_]')}`));
      const html = path.join(out, 'report.html');
      const report = qc(['report', '--report-destination', html]);
      expect(report.code, report.out).toBe(0);
      expect(report.stdout).toMatch(new RegExp(`Generating a report from '.*${runs[0].replace(/[-_]/g, '[-_]')}`));
      // the run lies outside the project folder, yet the report carries the project's name and description
      expect(fs.readFileSync(html, 'utf8')).toMatch(/Strategy Report: My Project/);
      expect(qc(['logs', '--live']).stderr).toMatch(/Could not find a recent live/);
    } finally {
      expect(qc(['config', 'unset', 'default-output-folder']).code).toBe(0);
      fs.rmSync(out, { recursive: true, force: true });
    }
  });

  test('config get/set/unset/list use ~/.quantlean/config (QUANTLEAN_HOME)', () => {
    expect(qc(['config', 'get', 'default-language']).stdout).toBe('typescript\n');
    expect(qc(['config', 'set', 'default-output-folder', '/tmp/x']).code).toBe(0);
    expect(fs.existsSync(path.join(home, 'config'))).toBe(true);
    expect(qc(['config', 'get', 'default-output-folder']).stdout).toBe('/tmp/x\n');
    expect(qc(['config', 'list']).stdout).toMatch(/default-output-folder\s+\/tmp\/x/);
    expect(qc(['config', 'unset', 'default-output-folder']).code).toBe(0);
    expect(qc(['config', 'get', 'default-output-folder']).stderr).toMatch(/doesn't have a value set/);
    expect(qc(['config', 'get', 'bogus']).stderr).toMatch(/doesn't exist an option/);
    // --verbose: the file read or missing, the change made, the file written
    const set = qc(['config', 'set', 'default-output-folder', '/tmp/y', '--verbose']);
    expect(set.stdout).toMatch(/^Debug: Read .*config: \d+ option\(s\) set$/m);
    expect(set.stdout).toMatch(/^Debug: Setting 'default-output-folder' for the first time$/m);
    expect(set.stdout).toMatch(/^Debug: Wrote .*config$/m);
    const get = qc(['config', 'get', 'default-language', '--verbose']);
    expect(get.stdout).toMatch(/^Debug: 'default-language' is not set in the file, default 'typescript'$/m);
    expect(get.stdout.trim().split('\n').pop()).toBe('typescript');
    expect(qc(['config', 'unset', 'default-output-folder', '--verbose']).stdout).toMatch(/^Debug: Removing 'default-output-folder' \(was '\/tmp\/y'\)$/m);
    expect(qc(['config', 'list', '--verbose']).stdout).toMatch(/^Debug: Read .*config/m);
  });

  test('delete-project removes a project and refuses non projects', () => {
    expect(qc(['delete-project', 'Syntax']).code).toBe(0);
    expect(fs.existsSync(path.join(workspace, 'Syntax'))).toBe(false);
    expect(qc(['delete-project', 'data']).stderr).toMatch(/not a project/);
  });

  test('--help output follows the lean-cli (click) layout', () => {
    const r = qc(['--help']);
    expect(r.stdout).toMatch(/^Usage: quantlean \[OPTIONS\] COMMAND \[ARGS\]\.\.\.\n\n  /);
    expect(r.stdout).toMatch(/\nCommands:\n  backtest\s+Backtest a project locally/);
    const b = qc(['backtest', '--help']);
    expect(b.stdout).toMatch(/^Usage: quantlean backtest \[OPTIONS\] PROJECT\n/);
    expect(b.stdout).toMatch(/--parameter NAME VALUE/);
    expect(qc(['backtest']).stderr).toMatch(/^Usage: quantlean backtest \[OPTIONS\] PROJECT\nTry 'quantlean backtest --help' for help\.\n\nError: Missing argument 'PROJECT'\./);
  });

  test('--debug inspector starts the engine worker with the Node inspector waiting on port 9229', async () => {
    // own process group: the CLI and its forked engine host (paused on --inspect-brk) are killed together
    const child = spawn(process.execPath, [bin, 'backtest', 'My Project', '--debug', 'inspector'], { cwd: workspace, env: env(), detached: true });
    let text = '';
    const seen = new Promise((resolve) => {
      const onData = (d) => { text += d; if (/Debugger listening on ws:\/\/127\.0\.0\.1:9229/.test(text)) resolve(true); };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      setTimeout(() => resolve(false), 60_000);
    });
    const ok = await seen;
    child.kill('SIGTERM'); // the CLI's signal handler takes the engine host down with it
    await new Promise((r) => setTimeout(r, 300));
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    expect(ok, text).toBe(true);
    expect(text).toMatch(/waits for a Node debugger/);
  });
});
