/**
 * `quantlean data generate` (LEAN's RandomDataGenerator in wasm) and `quantlean data download` (a JS data provider's getHistory
 * → LeanDataWriter in wasm) end to end, including a backtest on the generated data.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { readLeanCsv } from '../../lib/live/zip.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const upstreamData = path.join(repoRoot, 'lean', 'upstream', 'Data');
const replayModule = path.join(repoRoot, 'tests', 'live', 'fixtures', 'replay-project', 'modules', 'replay.data.ts');

let workspace;
let home;
const qc = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: { ...process.env, QUANTLEAN_HOME: home, ...(opts.env ?? {}) }, encoding: 'utf8', timeout: 15 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-data-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
  expect(qc(['init', '--language', 'typescript']).code).toBe(0);
});
afterAll(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

describe('quantlean data generate', () => {
  test('option validation happens before the engine starts', () => {
    expect(qc(['data', 'generate', '--start', '2024-01-01', '--symbol-count', '1']).stderr).toMatch(/yyyyMMdd/);
    expect(qc(['data', 'generate', '--start', '20240101']).stderr).toMatch(/--symbol-count/);
    expect(qc(['data', 'generate', '--start', '20240101', '--symbol-count', '1', '--security-type', 'Option', '--resolution', 'Daily']).stderr).toMatch(/Option.*Minute/);
    expect(qc(['data', 'generate', '--start', '19970101', '--symbol-count', '1']).stderr).toMatch(/19980101/);
  });

  test('daily equity data with map files and coarse universe files; a backtest reads the generated ticker', () => {
    const r = qc(['data', 'generate', '--start', '20240102', '--end', '20240329', '--symbol-count', '2', '--resolution', 'Daily', '--random-seed', '7', '--ipo-percentage', '0', '--rename-percentage', '0', '--splits-percentage', '0', '--dividends-percentage', '0']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully generated data for 2 Equity symbol\(s\) \(usa, Daily, 20240102\.\.20240329\) with coarse universe files/);
    const dailyDir = path.join(workspace, 'data', 'equity', 'usa', 'daily');
    const generated = fs.readdirSync(dailyDir).filter((n) => n.endsWith('.zip') && n !== 'spy.zip');
    expect(generated.length, generated.join()).toBe(2);
    const ticker = generated[0].replace('.zip', '');
    const rows = readLeanCsv(path.join(dailyDir, generated[0]));
    expect(rows.length).toBeGreaterThan(50); // ~62 trading days
    expect(rows[0]).toMatch(/^2024010\d 00:00,\d+,\d+,\d+,\d+,\d+$/);
    expect(fs.existsSync(path.join(workspace, 'data', 'equity', 'usa', 'map_files', `${ticker}.csv`))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'data', 'equity', 'usa', 'factor_files', `${ticker}.csv`))).toBe(true);
    const coarse = path.join(workspace, 'data', 'equity', 'usa', 'fundamental', 'coarse');
    expect(fs.existsSync(coarse) && fs.readdirSync(coarse).length > 0).toBe(true);

    // the generated data is read by a backtest
    const project = path.join(workspace, 'GenTest');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'config.json'), JSON.stringify({ 'algorithm-language': 'TypeScript', parameters: {}, 'local-id': 1 }));
    fs.writeFileSync(path.join(project, 'main.ts'), `export class GenTest extends QCAlgorithm {
  private sym!: QCSymbol;
  bars = 0;
  initialize(): void {
    this.setStartDate(2024, 1, 2); this.setEndDate(2024, 3, 28); this.setCash(100000);
    this.sym = this.addEquity('${ticker.toUpperCase()}', Resolution.Daily).symbol;
  }
  onData(data: Slice): void {
    if (!data.bars.containsKey(this.sym)) return;
    this.bars++;
    if (!this.portfolio.invested) this.setHoldings(this.sym, 0.5);
  }
  onEndOfAlgorithm(): void { this.debug(\`bars=\${this.bars}\`); }
}
`);
    const b = qc(['backtest', 'GenTest']);
    expect(b.code, b.out).toBe(0);
    const bars = Number(b.stdout.match(/bars=(\d+)/)?.[1] ?? 0);
    expect(bars).toBeGreaterThan(50);
    expect(b.stdout).toMatch(/Total Orders\s+1/);
  });
});

describe('quantlean data download', () => {
  test('a JS provider with getHistory writes LEAN zip files identical to the source data', () => {
    fs.mkdirSync(path.join(workspace, 'modules'), { recursive: true });
    fs.copyFileSync(replayModule, path.join(workspace, 'modules', 'replay.data.ts'));
    const target = path.join(workspace, 'data', 'equity', 'usa', 'minute', 'spy', '20131008_trade.zip');
    const source = path.join(upstreamData, 'equity', 'usa', 'minute', 'spy', '20131008_trade.zip');
    fs.rmSync(target, { force: true });
    const r = qc(['data', 'download', '--data-provider-historical', 'replay', '--ticker', 'SPY', '--resolution', 'Minute', '--security-type', 'Equity', '--start', '20131008', '--end', '20131009', '--data-type', 'Trade,Quote'], { env: { QC_REPLAY_SOURCE: upstreamData } });
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully downloaded \d+ data points of SPY in 2 request\(s\)/);
    expect(fs.existsSync(target)).toBe(true);
    const written = readLeanCsv(target);
    const expected = readLeanCsv(source);
    expect(written.length).toBe(expected.length);
    expect(written.slice(0, 3)).toEqual(expected.slice(0, 3));
    expect(written).toEqual(expected);
    const quote = readLeanCsv(path.join(workspace, 'data', 'equity', 'usa', 'minute', 'spy', '20131009_quote.zip'));
    expect(quote).toEqual(readLeanCsv(path.join(upstreamData, 'equity', 'usa', 'minute', 'spy', '20131009_quote.zip')));
    // the written data runs through a backtest (the sample project of create-project uses SPY minute of that week)
    const c = qc(['create-project', 'Dl']);
    expect(c.code, c.out).toBe(0);
    const b = qc(['backtest', 'Dl']);
    expect(b.code, b.out).toBe(0);
    expect(b.stdout).toMatch(/Total Orders\s+1/);
  });

  test('errors: unknown module, the QuantConnect provider, a provider without data', () => {
    expect(qc(['data', 'download', '--data-provider-historical', 'nope', '--ticker', 'SPY', '--resolution', 'Minute', '--start', '20131008']).stderr).toMatch(/Cannot find the data provider 'nope'/);
    expect(qc(['data', 'download', '--data-provider-historical', 'QuantConnect', '--ticker', 'SPY', '--resolution', 'Minute', '--start', '20131008']).stderr).toMatch(/not available locally/);
    const r = qc(['data', 'download', '--data-provider-historical', 'replay', '--ticker', 'SPY', '--resolution', 'Daily', '--start', '20131008', '--end', '20131009'], { env: { QC_REPLAY_SOURCE: upstreamData } });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/returned no data/);
  });
});
