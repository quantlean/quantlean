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

describe('quantlean data generate: other asset classes', () => {
  test('minute crypto on Binance (trades and quotes) and minute forex on Oanda (quotes); a backtest trades the generated pairs', () => {
    const crypto = qc(['data', 'generate', '--start', '20240102', '--end', '20240105', '--tickers', 'BTCUSDT,ETHUSDT', '--security-type', 'Crypto', '--market', 'binance', '--resolution', 'Minute', '--random-seed', '11']);
    expect(crypto.code, crypto.out).toBe(0);
    expect(crypto.stdout).toMatch(/Successfully generated data for 2 Crypto symbol\(s\) \(binance, Minute, 20240102\.\.20240105\)/);
    const abc = path.join(workspace, 'data', 'crypto', 'binance', 'minute', 'btcusdt'); // the generator takes tickers the symbol properties database knows
    const days = fs.readdirSync(abc).sort();
    expect(days.filter((n) => n.endsWith('_trade.zip'))).toEqual(['20240102_trade.zip', '20240103_trade.zip', '20240104_trade.zip']);
    expect(days.filter((n) => n.endsWith('_quote.zip'))).toHaveLength(3);
    const trades = readLeanCsv(path.join(abc, '20240102_trade.zip'));
    expect(trades.length).toBeGreaterThan(1000); // dense: most of the 1440 minutes of a crypto day
    expect(trades[0]).toMatch(/^\d+,[\d.]+,[\d.]+,[\d.]+,[\d.]+,[\d.]+$/); // ms of the day, OHLC with decimals, volume

    const forex = qc(['data', 'generate', '--start', '20240102', '--end', '20240104', '--tickers', 'EURUSD', '--security-type', 'Forex', '--market', 'oanda', '--resolution', 'Minute', '--random-seed', '11']);
    expect(forex.code, forex.out).toBe(0);
    const eur = path.join(workspace, 'data', 'forex', 'oanda', 'minute', 'eurusd');
    expect(fs.readdirSync(eur).sort()).toEqual(['20240102_quote.zip', '20240103_quote.zip']);

    const project = path.join(workspace, 'GenPairs');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'config.json'), JSON.stringify({ 'algorithm-language': 'TypeScript', parameters: {}, 'local-id': 2 }));
    fs.writeFileSync(path.join(project, 'main.ts'), `export class GenPairs extends QCAlgorithm {
  private abc!: QCSymbol;
  private eur!: QCSymbol;
  counts = { abcTrades: 0, abcQuotes: 0, eurQuotes: 0 };
  initialize(): void {
    this.setStartDate(2024, 1, 2); this.setEndDate(2024, 1, 3);
    this.setBrokerageModel(BrokerageName.Binance, AccountType.Cash);
    this.setCash('USDT', 100000); // the pair is quoted in USDT: a USD balance cannot buy it on a cash account
    this.abc = this.addCrypto('BTCUSDT', Resolution.Minute, Market.Binance).symbol;
    this.eur = this.addForex('EURUSD', Resolution.Minute, Market.Oanda).symbol;
  }
  onData(data: Slice): void {
    if (data.bars.containsKey(this.abc)) this.counts.abcTrades++;
    if (data.quoteBars.containsKey(this.abc)) this.counts.abcQuotes++;
    if (data.quoteBars.containsKey(this.eur)) this.counts.eurQuotes++;
    if (!this.portfolio.invested && data.bars.containsKey(this.abc)) this.setHoldings(this.abc, 0.5);
  }
  onEndOfAlgorithm(): void { this.debug(\`counts=\${JSON.stringify(this.counts)} abc=\${this.portfolio.get(this.abc).quantity > 0}\`); }
}
`);
    const b = qc(['backtest', 'GenPairs']);
    expect(b.code, b.out).toBe(0);
    const counts = JSON.parse(b.stdout.match(/counts=(\{[^}]+\})/)?.[1] ?? '{}');
    expect(counts.abcTrades).toBeGreaterThan(2000); // two crypto days of minutes
    expect(counts.abcQuotes).toBeGreaterThan(2000);
    expect(counts.eurQuotes).toBeGreaterThan(1000); // forex trades around the clock on weekdays
    expect(b.stdout, b.out).toMatch(/abc=true/);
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

  test('the request cache and the retries: a failing request is retried, answered chunks are skipped by the next run, --overwrite asks again, exhausted retries end with the failures listed', () => {
    // a provider over the replay one that counts its calls in a file and fails as the environment tells it to
    fs.copyFileSync(replayModule, path.join(workspace, 'modules', 'replay.data.ts'));
    fs.writeFileSync(path.join(workspace, 'modules', 'flaky.data.ts'), `
import fs from 'node:fs';
import Replay from './replay.data';
export default class Flaky extends Replay {
  async getHistory(request: any): Promise<any> {
    const file = process.env.QC_FLAKY_COUNTER!;
    const n = (fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0) + 1;
    fs.writeFileSync(file, String(n));
    if (process.env.QC_FLAKY_FAIL === 'always' || (process.env.QC_FLAKY_FAIL === 'first' && n === 1)) throw new Error('HTTP 429 Too Many Requests');
    return super.getHistory(request);
  }
}
`);
    const counter = path.join(workspace, 'flaky-counter.txt');
    const manifest = path.join(workspace, 'data', '.quantlean-download.json');
    const env = { QC_REPLAY_SOURCE: upstreamData, QC_FLAKY_COUNTER: counter };
    const args = ['data', 'download', '--data-provider-historical', 'flaky', '--ticker', 'IBM', '--resolution', 'Minute', '--security-type', 'Equity', '--start', '20131008', '--end', '20131009', '--data-type', 'Trade,Quote', '--retry-delay', '10'];
    fs.rmSync(path.join(workspace, 'data', 'equity', 'usa', 'minute', 'ibm'), { recursive: true, force: true });
    fs.rmSync(manifest, { force: true });
    fs.rmSync(counter, { force: true });
    // the first request fails once and is retried: two chunks (trade and quote), three calls
    let r = qc(args, { env: { ...env, QC_FLAKY_FAIL: 'first' } });
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully downloaded \d+ data points of IBM in 3 request\(s\) after 1 retry into/);
    expect(fs.readFileSync(counter, 'utf8')).toBe('3');
    const recorded = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    expect(Object.keys(recorded)).toEqual(['flaky.data.ts|Equity|usa|IBM|Trade|Minute|2013-10-08|2013-10-09', 'flaky.data.ts|Equity|usa|IBM|Quote|Minute|2013-10-08|2013-10-09']);
    expect(Object.values(recorded).every((e) => e.points > 0 && /^20\d\d-/.test(e.completedAt))).toBe(true);
    // the second run asks the provider nothing
    fs.rmSync(counter, { force: true });
    r = qc(args, { env });
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully downloaded 0 data points of IBM in 0 request\(s\) \(2 chunk\(s\) already downloaded, skipped\) into/);
    expect(fs.existsSync(counter)).toBe(false);
    // --overwrite asks again
    r = qc([...args, '--overwrite'], { env });
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/in 2 request\(s\) into/);
    expect(fs.readFileSync(counter, 'utf8')).toBe('2');
    // retries exhausted: every chunk fails, the run goes on and ends with the failures listed
    fs.rmSync(counter, { force: true });
    r = qc([...args, '--overwrite', '--retries', '1'], { env: { ...env, QC_FLAKY_FAIL: 'always' } });
    expect(r.code, r.out).toBe(1);
    expect(r.stderr).toMatch(/Error: 2 request\(s\) failed after 1 retries:\n  IBM Trade Minute 2013-10-08\.\.2013-10-09: HTTP 429 Too Many Requests\n  IBM Quote Minute/);
    expect(fs.readFileSync(counter, 'utf8')).toBe('4'); // two attempts per chunk
    expect(qc([...args, '--retries', '-1'], { env }).stderr).toMatch(/--retries/);
  });

  test('errors: unknown module, the QuantConnect provider, a provider without data', () => {
    expect(qc(['data', 'download', '--data-provider-historical', 'nope', '--ticker', 'SPY', '--resolution', 'Minute', '--start', '20131008']).stderr).toMatch(/Cannot find the data provider 'nope'/);
    expect(qc(['data', 'download', '--data-provider-historical', 'QuantConnect', '--ticker', 'SPY', '--resolution', 'Minute', '--start', '20131008']).stderr).toMatch(/not available locally/);
    const r = qc(['data', 'download', '--data-provider-historical', 'replay', '--ticker', 'SPY', '--resolution', 'Daily', '--start', '20131008', '--end', '20131009'], { env: { QC_REPLAY_SOURCE: upstreamData } });
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/returned no data/);
  });
});
