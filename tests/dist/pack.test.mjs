/**
 * Phase 10 acceptance: `npm pack` → `npm install -g` of the tarball into a throwaway prefix → the installed `quantlean`
 * runs init / create-project / backtest / live deploy without the .NET SDK or this checkout on the PATH.
 * Slow (installs the Babel dependencies from the registry): QC_DIST_TEST=0 skips it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const replayFixture = path.join(repoRoot, 'tests', 'live', 'fixtures', 'replay-project');
// no dotnet, no repo: the PATH holds one folder with links to node, sh and env only (CI images ship dotnet in /usr/bin,
// so filtering the system folders is not enough), and the dotnet locations the CLI knows are blanked
let cleanPath;
function makeCleanBin(dir) {
  fs.mkdirSync(dir);
  const link = (name, target) => { if (target && fs.existsSync(target)) fs.symlinkSync(target, path.join(dir, name)); };
  link('node', process.execPath);
  for (const name of ['sh', 'env']) link(name, ['/usr/bin', '/bin'].map((d) => path.join(d, name)).find((f) => fs.existsSync(f)));
  return dir;
}

let scratch, prefix, workspace, home, tarball, cli, pkgDir;
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? workspace, encoding: 'utf8', timeout: opts.timeout ?? 10 * 60 * 1000, env: { ...process.env, PATH: cleanPath, QUANTLEAN_HOME: home, QUANTLEAN_RUNTIME: '', QUANTLEAN_DOTNET: '', DOTNET_ROOT: '', ...(opts.env ?? {}) } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: `${r.stdout}\n${r.stderr}` };
};
const qc = (args, opts = {}) => sh(process.execPath, [cli, ...args], opts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(process.env.QC_DIST_TEST === '0')('npm pack + install -g', () => {
  beforeAll(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-dist-'));
    prefix = path.join(scratch, 'prefix');
    workspace = path.join(scratch, 'ws');
    home = path.join(scratch, 'home');
    fs.mkdirSync(prefix); fs.mkdirSync(workspace); fs.mkdirSync(home);
    cleanPath = makeCleanBin(path.join(scratch, 'bin'));
    const pack = spawnSync('npm', ['pack', '--pack-destination', scratch, '--json'], { cwd: repoRoot, encoding: 'utf8', timeout: 10 * 60 * 1000 });
    if (pack.status !== 0) throw new Error(`npm pack failed: ${pack.stdout}\n${pack.stderr}`);
    const info = JSON.parse(pack.stdout)[0];
    tarball = path.join(scratch, info.filename);
    const names = info.files.map((f) => f.path);
    expect(names).toContain('runtime/_framework/dotnet.js');
    expect(names).toContain('runtime/build.json');
    expect(names.some((n) => n.startsWith('runtime/docs/'))).toBe(false);
    expect(names.some((n) => /^(lean|scripts|tests|docs)\//.test(n))).toBe(false);
    const install = spawnSync('npm', ['install', '-g', '--prefix', prefix, '--no-fund', '--no-audit', tarball], { cwd: scratch, encoding: 'utf8', timeout: 10 * 60 * 1000, env: { ...process.env, npm_config_update_notifier: 'false' } });
    if (install.status !== 0) throw new Error(`npm install -g failed: ${install.stdout}\n${install.stderr}`);
    pkgDir = path.join(prefix, 'lib', 'node_modules', 'quantlean');
    cli = path.join(pkgDir, 'bin', 'quantlean.mjs');
    expect(fs.existsSync(path.join(prefix, 'bin', 'quantlean'))).toBe(true);
  }, 15 * 60 * 1000);

  afterAll(() => {
    const liveRoot = path.join(workspace, 'ReplayParity', 'live');
    if (fs.existsSync(liveRoot)) for (const d of fs.readdirSync(liveRoot)) { try { process.kill(Number(fs.readFileSync(path.join(liveRoot, d, 'pid'), 'utf8')), 'SIGKILL'); } catch {} }
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  test('the installed package carries the runtime, the typings and the sample data, and nothing from the checkout', () => {
    expect(fs.existsSync(path.join(pkgDir, 'runtime', '_framework', 'dotnet.native.wasm'))).toBe(true);
    expect(['aot', 'interpreter']).toContain(JSON.parse(fs.readFileSync(path.join(pkgDir, 'runtime', 'build.json'), 'utf8')).mode);
    expect(fs.existsSync(path.join(pkgDir, 'types', 'globals.d.ts'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'api-manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'sample-data', 'equity'))).toBe(true);
    expect(fs.existsSync(path.join(pkgDir, 'lean'))).toBe(false);
    expect(fs.existsSync(path.join(pkgDir, 'runtime', 'docs'))).toBe(false);
    const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
    expect(qc(['--version']).stdout.trim()).toBe(`quantlean, version ${version}`);
    // the global bin shim works too
    const shim = sh(path.join(prefix, 'bin', 'quantlean'), ['--version']);
    expect(shim.code, shim.out).toBe(0);
    expect(sh('sh', ['-c', 'command -v dotnet']).code).not.toBe(0);
  });

  test('init, create-project and backtest work from the installed package without the .NET SDK', () => {
    const init = qc(['init', '--language', 'typescript']);
    expect(init.code, init.out).toBe(0);
    expect(fs.existsSync(path.join(workspace, 'lean.json'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'data', 'equity', 'usa', 'minute', 'spy'))).toBe(true);
    const create = qc(['create-project', 'My Project']);
    expect(create.code, create.out).toBe(0);
    const bt = qc(['backtest', 'My Project']);
    expect(bt.code, bt.out).toBe(0);
    expect(bt.stdout).toMatch(/Total Orders\s+1/);
    expect(bt.stdout).toMatch(/Purchased Stock/);
    const runs = fs.readdirSync(path.join(workspace, 'My Project', 'backtests'));
    expect(runs.length).toBe(1);
    const files = fs.readdirSync(path.join(workspace, 'My Project', 'backtests', runs[0]));
    expect(files.some((f) => f.endsWith('-summary.json'))).toBe(true);
    expect(files).toContain('log.txt');
    // the typings resolve for the project: tsc from the checkout against the installed package's globals
    const tsc = spawnSync(process.execPath, [path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', path.join(workspace, 'My Project', 'tsconfig.json')], { cwd: workspace, encoding: 'utf8', timeout: 5 * 60 * 1000 });
    expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0);
  });

  test('live deploy with the paper brokerage and the replay feed runs from the installed package', async () => {
    fs.cpSync(replayFixture, path.join(workspace, 'ReplayParity'), { recursive: true });
    const deploy = qc(['live', 'deploy', 'ReplayParity', '--brokerage', 'Paper Trading', '--data-provider-live', 'replay', '-d'], { env: { QC_REPLAY_END: '2013-10-08T00:00:00Z', QC_REPLAY_HOLD: '1' } });
    expect(deploy.code, deploy.out).toBe(0);
    expect(deploy.stdout).toMatch(/Successfully started live trading for 'ReplayParity'/);
    const liveRoot = path.join(workspace, 'ReplayParity', 'live');
    const dir = () => { const n = fs.existsSync(liveRoot) ? fs.readdirSync(liveRoot).sort() : []; return n.length ? path.join(liveRoot, n[n.length - 1]) : null; };
    const log = () => { try { return fs.readFileSync(path.join(dir(), 'log.txt'), 'utf8'); } catch { return ''; } };
    const started = Date.now();
    while (!/OrderEvent\(\).*Filled|Status: Filled/.test(log())) {
      if (Date.now() - started > 3 * 60 * 1000) throw new Error(`no fill in the live log:\n${log().slice(-3000)}`);
      await sleep(500);
    }
    const stop = qc(['live', 'stop', 'ReplayParity']);
    expect(stop.code, stop.out).toBe(0);
    const t = Date.now();
    while (fs.existsSync(path.join(dir(), 'pid')) && Date.now() - t < 60_000) await sleep(300);
    expect(fs.existsSync(path.join(dir(), 'pid'))).toBe(false);
  }, 5 * 60 * 1000);
});
