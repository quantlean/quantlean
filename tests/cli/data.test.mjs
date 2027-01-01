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

  test('a derivative range without a Friday is refused by the generator with a hint', () => {
    // LEAN picks the expiry on a Friday inside the range: Tuesday to Thursday has none
    const r = qc(['data', 'generate', '--start', '20240102', '--end', '20240104', '--tickers', 'AAA', '--security-type', 'Option', '--resolution', 'Minute']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/requested day of week.*Option and Future data need an expiry inside the range.*Fridays/);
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

  test('minute futures on CME: contract data, universe files and the daily files; a backtest reads the chain and buys the front contract', () => {
    // the generator places the expiry on a Friday of the range and names the data by that contract month; the backtest resolves the
    // month through LEAN's expiry functions, so the ticker must be one LEAN knows and the range must sit inside a listed contract
    // month (ES lists March, June, September, December): March 2024 expires on the 15th
    const futures = qc(['data', 'generate', '--start', '20240301', '--end', '20240318', '--tickers', 'ES', '--security-type', 'Future', '--market', 'cme', '--resolution', 'Minute', '--random-seed', '7']);
    expect(futures.code, futures.out).toBe(0);
    expect(futures.stdout).toMatch(/Successfully generated data for 1 Future symbol\(s\) \(cme, Minute, 20240301\.\.20240318\)/);
    const es = path.join(workspace, 'data', 'future', 'cme', 'minute', 'es');
    const days = fs.readdirSync(es).sort();
    expect(days.filter((n) => n.endsWith('_trade.zip'))[0]).toBe('20240301_trade.zip');
    expect(days.filter((n) => n.endsWith('_quote.zip')).length).toBeGreaterThanOrEqual(10);
    expect(days.filter((n) => n.endsWith('_openinterest.zip')).length).toBeGreaterThanOrEqual(10);
    const universes = fs.readdirSync(path.join(workspace, 'data', 'future', 'cme', 'universes', 'es')).sort();
    expect(universes[0]).toBe('20240301.csv');
    const universe = fs.readFileSync(path.join(workspace, 'data', 'future', 'cme', 'universes', 'es', '20240304.csv'), 'utf8').trim().split('\n');
    expect(universe[0]).toBe('#expiry,open,high,low,close,volume,open_interest');
    expect(universe[1]).toMatch(/^202403,[\d.]+,[\d.]+,[\d.]+,[\d.]+,\d+,\d+$/);
    expect(fs.readdirSync(path.join(workspace, 'data', 'future', 'cme', 'daily')).sort()).toEqual(['es_openinterest.zip', 'es_trade.zip']); // the daily files feed the universe: trades and open interest, no quotes

    const project = path.join(workspace, 'GenFutures');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'config.json'), JSON.stringify({ 'algorithm-language': 'TypeScript', parameters: {}, 'local-id': 3 }));
    fs.writeFileSync(path.join(project, 'main.ts'), `export class GenFutures extends QCAlgorithm {
  private es!: Future;
  private chains = 0; private contracts = new Set<string>(); private added: string[] = [];
  initialize(): void {
    this.setStartDate(2024, 3, 1); this.setEndDate(2024, 3, 14); this.setCash(1_000_000);
    this.es = this.addFuture('ES', Resolution.Minute, Market.CME);
    this.es.setFilter(0, 90);
  }
  onSecuritiesChanged(changes: SecurityChanges): void { for (const s of changes.addedSecurities) this.added.push(\`\${s.symbol.value}/\${s.symbol.id.date.toISOString().slice(0, 10)}\`); }
  onData(data: Slice): void {
    const chain = data.futureChains.get(this.es.symbol);
    if (!chain) return;
    this.chains++;
    for (const c of chain) this.contracts.add(c.symbol.value);
    if (!this.portfolio.invested && this.chains > 10) { const front = [...chain].sort((a, b) => a.expiry.getTime() - b.expiry.getTime())[0]; this.marketOrder(front.symbol, 1); }
  }
  onEndOfAlgorithm(): void { this.debug(\`added=\${this.added.join(',')} chains=\${this.chains} contracts=\${[...this.contracts].join(',')} invested=\${this.portfolio.invested} orders=\${this.transactions.ordersCount}\`); }
}
`);
    const b = qc(['backtest', 'GenFutures']);
    expect(b.code, b.out).toBe(0);
    const end = b.stdout.match(/added=.*orders=\d+/)?.[0] ?? b.out;
    expect(end).toMatch(/^added=\/ES\/1899-12-30,ES15H24\/2024-03-15 chains=\d{4} contracts=ES15H24 invested=true orders=1$/); // the canonical, then the March contract with LEAN's expiry
    expect(b.stdout).toMatch(/Total Orders\s+1/);
  }, 900_000);

  test('minute options on usa: the first day warms the volatility model up, the contracts follow; a backtest reads the chain and buys the put', () => {
    // option ticks are discarded until the underlying's volatility model is ready: at the default Daily resolution that is thirty
    // trading days, at Minute it is half an hour, so the second day holds contract data; a strike pair costs the QuantLib model a
    // price per tick, so a single pair and sparse ticks keep this to a minute
    const options = qc(['data', 'generate', '--start', '20240103', '--end', '20240106', '--tickers', 'AAA', '--security-type', 'Option', '--market', 'usa', '--resolution', 'Minute', '--random-seed', '7', '--chain-symbol-count', '1', '--volatility-model-resolution', 'Minute', '--data-density', 'Sparse']);
    expect(options.code, options.out).toBe(0);
    expect(options.stdout).toMatch(/Successfully generated data for 1 Option symbol\(s\) \(usa, Minute, 20240103\.\.20240106\)/);
    expect(options.stdout).toMatch(/\[\d+(\.\d+)?%\] Generating tick data/); // the progress lines show without --verbose
    const aaa = path.join(workspace, 'data', 'option', 'usa', 'minute', 'aaa');
    expect(fs.readdirSync(aaa).sort()).toEqual(['20240104_openinterest_american.zip', '20240104_quote_american.zip', '20240104_trade_american.zip', '20240105_openinterest_american.zip', '20240105_quote_american.zip', '20240105_trade_american.zip']);
    const universes = path.join(workspace, 'data', 'option', 'usa', 'universes', 'aaa');
    expect(fs.readdirSync(universes).sort()).toEqual(['20240103.csv', '20240104.csv', '20240105.csv']);
    const rows = (day) => fs.readFileSync(path.join(universes, `${day}.csv`), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').slice(0, 3).join(','));
    expect(rows('20240103')).toEqual([',,']); // the underlying alone
    expect(rows('20240104')).toEqual([',,', '20240112,128.000,C', '20240112,128.000,P']); // the expiry is the Friday after the range's Friday; the strike is random
    expect(fs.existsSync(path.join(workspace, 'data', 'equity', 'usa', 'minute', 'aaa', '20240103_trade.zip'))).toBe(true); // the underlying is generated too

    const project = path.join(workspace, 'GenOptions');
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'config.json'), JSON.stringify({ 'algorithm-language': 'TypeScript', parameters: {}, 'local-id': 4 }));
    fs.writeFileSync(path.join(project, 'main.ts'), `export class GenOptions extends QCAlgorithm {
  private option!: Option;
  private chains = 0; private contracts = new Set<string>(); private underlyingBars = 0;
  initialize(): void {
    this.setStartDate(2024, 1, 4); this.setEndDate(2024, 1, 5); this.setCash(100_000);
    this.addEquity('AAA', Resolution.Minute);
    this.option = this.addOption('AAA', Resolution.Minute);
    this.option.setFilter(-50, 50, 0, 30);
  }
  onData(data: Slice): void {
    if (data.bars.containsKey(this.option.symbol.underlying)) this.underlyingBars++;
    const chain = data.optionChains.get(this.option.symbol);
    if (!chain) return;
    this.chains++;
    for (const c of chain) this.contracts.add(\`\${OptionRight[c.right]}@\${c.strike}/\${c.expiry.toISOString().slice(0, 10)}\`);
    if (!this.portfolio.invested) { const priced = [...chain].filter((c) => c.lastPrice > 0)[0]; if (priced) { this.marketOrder(priced.symbol, 1); this.debug(\`bought \${priced.symbol.value} \${OptionRight[priced.right]} underlying=\${priced.underlyingLastPrice > 0} time=\${this.time.toISOString().slice(0, 16)}\`); } }
  }
  onEndOfAlgorithm(): void { this.debug(\`end underlyingBars=\${this.underlyingBars} chains=\${this.chains} contracts=\${[...this.contracts].sort().join(',')} invested=\${this.portfolio.invested} orders=\${this.transactions.ordersCount}\`); }
}
`);
    const b = qc(['backtest', 'GenOptions']);
    expect(b.code, b.out).toBe(0);
    // the chain of January 5 comes from the universe file of the 4th; the 4th itself has the underlying's file of the 3rd, with no contracts
    expect(b.stdout).toMatch(/bought AAA {3}240112P00128000 Put underlying=true time=2024-01-05T09:31/); // the first chain of the day; the call is out of the money and priced at zero
    expect(b.stdout.match(/end underlyingBars=\d+ chains=390 contracts=Call@128\/2024-01-12,Put@128\/2024-01-12 invested=true orders=1/), b.out).toBeTruthy();
  }, 900_000);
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
    if (process.env.QC_FLAKY_FAIL === 'null') return null;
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
    // a provider answering null (the data is not available from it, which is not "no data in the range"): the chunk is not
    // recorded as done, so the next run asks for it again (review of round 110: it used to be remembered as 0 data points
    // and skipped by every later run)
    fs.rmSync(counter, { force: true });
    fs.rmSync(manifest, { force: true });
    r = qc(args, { env: { ...env, QC_FLAKY_FAIL: 'null' } });
    expect(r.code, r.out).toBe(1); // no data at all is the CLI's warning and exit code 1, as before
    expect(r.stdout).toMatch(/Successfully downloaded 0 data points of IBM in 2 request\(s\) into/);
    expect(r.out).toMatch(/the provider returned no data for the request/);
    expect(fs.existsSync(manifest)).toBe(false);
    fs.rmSync(counter, { force: true });
    r = qc(args, { env });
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
