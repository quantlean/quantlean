/**
 * `qc-lean data import`: CSV / JSON / Parquet datasets → LEAN zip files through LeanDataWriter in wasm. The round trip
 * (LEAN zip → common format → import) must give the original rows byte for byte; a backtest reads an imported ticker
 * that has no map/factor files. The parsers are also tested on their own (no engine).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { parquetWriteFile } from 'hyparquet-writer';
import { readLeanCsv } from '../../lib/live/zip.mjs';
import { parseTime, parseWithFormat, readCsv, readJson, resolveRoles, inferKind, convertRows, parseColumnMap, parseColumnList, monthChunks, listImportFiles, detectFormat } from '../../lib/data/import.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'qc-lean.mjs');
const upstreamData = path.join(repoRoot, 'lean', 'upstream', 'Data');
const spyMinute = path.join(upstreamData, 'equity', 'usa', 'minute', 'spy');

const NY = (ms) => parseTime(new Date(ms).toISOString().slice(0, 19), { toUtc: (local) => local + 4 * 3600_000 }); // EDT wall clock → UTC

// ---- parsers (no engine) ------------------------------------------------------------------------------------------------

describe('data import: time parsing', () => {
  const utc = { toUtc: (ms) => ms };
  const plusTwo = { toUtc: (ms) => ms - 2 * 3600_000 }; // a wall clock of UTC+2
  test('ISO 8601 and date/time variants', () => {
    expect(parseTime('2013-10-08T13:31:00Z', utc)).toBe(Date.UTC(2013, 9, 8, 13, 31));
    expect(parseTime('2013-10-08T09:31:00-04:00', plusTwo)).toBe(Date.UTC(2013, 9, 8, 13, 31)); // explicit offset wins over --timezone
    expect(parseTime('2013-10-08 09:31:00', plusTwo)).toBe(Date.UTC(2013, 9, 8, 7, 31));
    expect(parseTime('2013-10-08 09:31', utc)).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(parseTime('2013-10-08', utc)).toBe(Date.UTC(2013, 9, 8));
    expect(parseTime('2013/10/08 09:31:00.250', utc)).toBe(Date.UTC(2013, 9, 8, 9, 31, 0, 250));
    expect(parseTime('20131008', utc)).toBe(Date.UTC(2013, 9, 8));
    expect(parseTime('20131008 09:31', utc)).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(parseTime('08.10.2013 09:31', utc)).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(parseTime('10/08/2013', utc)).toBe(Date.UTC(2013, 9, 8));
  });
  test('Unix time by magnitude, Date objects and BigInt', () => {
    const t = Date.UTC(2013, 9, 8, 13, 31);
    expect(parseTime(t / 1000, utc)).toBe(t);
    expect(parseTime(String(t / 1000), utc)).toBe(t);
    expect(parseTime(t, utc)).toBe(t);
    expect(parseTime(t * 1000, utc)).toBe(t);
    expect(parseTime(BigInt(t) * 1_000_000n, utc)).toBe(t);
    expect(parseTime(new Date(t), utc)).toBe(t);
  });
  test('custom --time-format', () => {
    expect(parseWithFormat('08.10.2013 09:31', 'dd.MM.yyyy HH:mm')).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(parseWithFormat('2013|10|08|09:31:05.5', 'yyyy|MM|dd|HH:mm:ss.f')).toBe(Date.UTC(2013, 9, 8, 9, 31, 5, 500));
    expect(parseTime('08.10.2013 09:31', { ...plusTwo, timeFormat: 'dd.MM.yyyy HH:mm' })).toBe(Date.UTC(2013, 9, 8, 7, 31));
    expect(() => parseWithFormat('2013-10-08', 'dd.MM.yyyy')).toThrow(/does not match/);
    expect(() => parseTime('yesterday', utc)).toThrow(/not a recognized time/);
  });
});

describe('data import: tables', () => {
  test('CSV: header detection, delimiter detection, quotes, comments, BOM', () => {
    const t = readCsv('\ufeffDate;Open;"High";Low;Close;Volume\n# comment\n2013-10-08;1;2;0.5;"1,5";10\n\n2013-10-09;1;2;0.5;1.6;20\r\n');
    expect(t.columns).toEqual(['Date', 'Open', 'High', 'Low', 'Close', 'Volume']);
    expect(t.rows).toEqual([['2013-10-08', '1', '2', '0.5', '1,5', '10'], ['2013-10-09', '1', '2', '0.5', '1.6', '20']]);
    expect(readCsv('a\tb\n1\t2\n').rows).toEqual([['1', '2']]);
    expect(() => readCsv('2013-10-08,1,2,0.5,1.5,10\n')).toThrow(/no header row/);
    const positional = readCsv('2013-10-08,1,2,0.5,1.5,10,extra\n', { columns: parseColumnList('time,open,high,low,close,volume') });
    expect(positional.columns).toEqual(['time', 'open', 'high', 'low', 'close', 'volume', '_']);
  });
  test('JSON shapes: records, arrays with --columns, pandas split/columns/index, wrapper object, NDJSON', () => {
    expect(readJson('[{"time":1,"close":2},{"time":3,"close":4,"volume":5}]')).toEqual({ columns: ['time', 'close', 'volume'], rows: [[1, 2, undefined], [3, 4, 5]] });
    expect(readJson('[[1,2],[3,4]]', { columns: ['time', 'close'] }).rows).toEqual([[1, 2], [3, 4]]);
    expect(() => readJson('[[1,2]]')).toThrow(/--columns/);
    expect(readJson('{"columns":["close"],"index":["2013-10-08"],"data":[[2]]}')).toEqual({ columns: ['index', 'close'], rows: [['2013-10-08', 2]] });
    expect(readJson('{"close":{"2013-10-08":2,"2013-10-09":3}}')).toEqual({ columns: ['index', 'close'], rows: [['2013-10-08', 2], ['2013-10-09', 3]] });
    expect(readJson('{"2013-10-08":{"close":2},"2013-10-09":{"close":3}}')).toEqual({ columns: ['index', 'close'], rows: [['2013-10-08', 2], ['2013-10-09', 3]] });
    expect(readJson('{"status":"ok","result":[{"time":1,"close":2}]}').rows).toEqual([[1, 2]]);
    expect(readJson('{"time":1,"close":2}\n{"time":3,"close":4}\n').rows).toEqual([[1, 2], [3, 4]]);
    expect(() => readJson('{"a":1}')).toThrow(/Unsupported JSON shape/);
    expect(() => readJson('nope')).toThrow(/Invalid JSON/);
  });
  test('roles: aliases, normalization, --map, kind inference', () => {
    const roles = resolveRoles(['Date Time', 'Open', 'High', 'Low', 'Adj Close', 'Close', 'Volume', 'Ticker']);
    expect(roles).toMatchObject({ time: 0, open: 1, high: 2, low: 3, close: 5, volume: 6, symbol: 7 });
    expect(inferKind(roles, { resolution: 'Minute' })).toBe('tradeBars');
    const mapped = resolveRoles(['Date', 'Adj Close'], parseColumnMap('time=Date,close=Adj Close'));
    expect(mapped).toMatchObject({ time: 0, close: 1 });
    expect(() => resolveRoles(['Date'], parseColumnMap('close=Px'))).toThrow(/no column 'Px'/);
    expect(() => parseColumnMap('bogus=X')).toThrow(/unknown role/);
    const quotes = resolveRoles(['ts', 'bid.open', 'bid.high', 'bid.low', 'bid.close', 'ask.open', 'ask.high', 'ask.low', 'ask.close']);
    expect(inferKind(quotes, { resolution: 'Minute' })).toBe('quoteBars');
    expect(inferKind(resolveRoles(['timestamp', 'price', 'size']), { resolution: 'Tick' })).toBe('ticks');
    expect(inferKind(resolveRoles(['timestamp', 'bid', 'ask']), { resolution: 'Minute' })).toBe('ticks');
    expect(() => inferKind(resolveRoles(['timestamp', 'foo']), { resolution: 'Minute' })).toThrow(/Cannot find price columns/);
    expect(() => inferKind(resolveRoles(['timestamp', 'close']), { resolution: 'Minute', dataType: 'Quote' })).toThrow(/bid\/ask/);
  });
  test('rows → records: defaults, bar end times, price scale, symbols, skipped rows', () => {
    const table = { columns: ['time', 'close', 'symbol'], rows: [['2013-10-08 09:31', '167.5', 'SPY'], ['2013-10-08 09:32', '', 'SPY'], ['2013-10-08 09:31', '50', 'AAPL'], ['', '1', 'SPY']] };
    const roles = resolveRoles(table.columns);
    const { groups, skipped } = convertRows(table, { roles, kind: 'tradeBars', resolution: 'Minute', toUtc: (ms) => ms, barTime: 'end', priceScale: 2 });
    expect(skipped).toBe(2);
    expect([...groups.keys()]).toEqual(['SPY', 'AAPL']);
    expect(groups.get('SPY')[0]).toEqual({ time: Date.UTC(2013, 9, 8, 9, 30), period: 60_000, open: 335, high: 335, low: 335, close: 335, volume: 0 });
    const ticker = convertRows(table, { roles, kind: 'tradeBars', resolution: 'Minute', toUtc: (ms) => ms, ticker: 'X' });
    expect([...ticker.groups.keys()]).toEqual(['X']);
    expect(() => convertRows({ columns: ['time', 'close'], rows: [['2013-10-08', '1']] }, { roles: resolveRoles(['time', 'close']), kind: 'tradeBars', resolution: 'Daily', toUtc: (ms) => ms })).toThrow(/Cannot tell the ticker/);
    expect(() => convertRows({ columns: ['time', 'close'], rows: [['2013-10-08', 'abc']] }, { roles: resolveRoles(['time', 'close']), kind: 'tradeBars', resolution: 'Daily', toUtc: (ms) => ms, ticker: 'X' })).toThrow(/row 1: 'abc' in column 'close' is not a number/);
    const ticks = convertRows({ columns: ['t', 'price', 'size', 'type'], rows: [['1381239060', '167.5', '100', 'trade'], ['1381239061', '', '', 'quote']] }, { roles: resolveRoles(['t', 'price', 'size', 'type']), kind: 'ticks', resolution: 'Tick', toUtc: (ms) => ms, ticker: 'SPY' });
    expect(ticks.groups.get('SPY')).toEqual([
      { time: 1381239060000, type: 'trade', price: 167.5, quantity: 100, bidPrice: 0, bidSize: 0, askPrice: 0, askSize: 0 },
      { time: 1381239061000, type: 'quote', price: 0, quantity: 0, bidPrice: 0, bidSize: 0, askPrice: 0, askSize: 0 },
    ]);
    const quote = convertRows({ columns: ['time', 'bid', 'ask'], rows: [['2013-10-08 09:31', '1', '2']] }, { roles: resolveRoles(['time', 'bid', 'ask']), kind: 'quoteBars', resolution: 'Minute', toUtc: (ms) => ms, ticker: 'EURUSD' });
    expect(quote.groups.get('EURUSD')[0]).toMatchObject({ bid: { open: 1, high: 1, low: 1, close: 1 }, ask: { open: 2, high: 2, low: 2, close: 2 } });
  });
  test('month chunks and file listing', () => {
    const many = Array.from({ length: 60_001 }, (_, i) => ({ time: Date.UTC(2013, 9, 1) + i * 60_000 }));
    const chunks = monthChunks(many, 'Minute');
    expect(chunks.length).toBe(2);
    expect(chunks[0].length + chunks[1].length).toBe(60_001);
    expect(monthChunks(many, 'Daily').length).toBe(1);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-lean-import-'));
    fs.writeFileSync(path.join(dir, 'b.csv'), 'x');
    fs.writeFileSync(path.join(dir, 'a.parquet'), 'x');
    fs.writeFileSync(path.join(dir, 'readme.md'), 'x');
    expect(listImportFiles(dir).map((f) => path.basename(f))).toEqual(['a.parquet', 'b.csv']);
    expect(() => listImportFiles(path.join(dir, 'missing.csv'))).toThrow(/Cannot find/);
    expect(detectFormat('x.jsonl')).toBe('json');
    expect(() => detectFormat('x.xlsx')).toThrow(/--format/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// ---- end to end through the CLI and the engine ---------------------------------------------------------------------------

let workspace;
let home;
let datasets;
const qc = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: { ...process.env, QC_LEAN_HOME: home, ...(opts.env ?? {}) }, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};
const leanRows = (zip) => readLeanCsv(zip).map((l) => l.split(','));
const dataFile = (...p) => path.join(workspace, 'data', ...p);

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-lean-import-ws-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-lean-import-home-'));
  datasets = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-lean-import-ds-'));
  expect(qc(['init', '--language', 'typescript']).code).toBe(0);
  // the import targets of the sample data are removed so the comparison is against what the import wrote
  for (const f of ['20131008_trade.zip', '20131009_quote.zip', '20131010_trade.zip']) fs.rmSync(dataFile('equity', 'usa', 'minute', 'spy', f), { force: true });

  // minute trade bars of 2013-10-08 as CSV (New York wall clock), JSON records and Parquet (UTC timestamps, BigInt volume)
  const trade = leanRows(path.join(spyMinute, '20131008_trade.zip'));
  const dayStart = Date.UTC(2013, 9, 8);
  const recs = trade.map(([ms, o, h, l, c, v]) => ({ time: new Date(dayStart + Number(ms)).toISOString().slice(0, 19).replace('T', ' '), open: o / 10000, high: h / 10000, low: l / 10000, close: c / 10000, volume: Number(v) }));
  fs.writeFileSync(path.join(datasets, 'spy_minute.csv'), 'Date Time,Open,High,Low,Close,Volume\n' + recs.map((r) => `${r.time},${r.open},${r.high},${r.low},${r.close},${r.volume}`).join('\n') + '\n');
  fs.writeFileSync(path.join(datasets, 'spy_minute.json'), JSON.stringify({ symbol: 'SPY', candles: recs }));
  parquetWriteFile({
    filename: path.join(datasets, 'spy_minute.parquet'),
    columnData: [
      { name: 'timestamp', data: trade.map(([ms]) => new Date(dayStart + Number(ms) + 4 * 3600_000)) },
      { name: 'open', data: recs.map((r) => r.open) }, { name: 'high', data: recs.map((r) => r.high) }, { name: 'low', data: recs.map((r) => r.low) }, { name: 'close', data: recs.map((r) => r.close) },
      { name: 'volume', data: recs.map((r) => BigInt(r.volume)) },
    ],
  });
  // quote bars of 2013-10-09 as semicolon CSV with Unix seconds and dotted column names
  const quote = leanRows(path.join(spyMinute, '20131009_quote.zip'));
  const q0 = Date.UTC(2013, 9, 9) + 4 * 3600_000;
  fs.writeFileSync(path.join(datasets, 'spy_quote.csv'), 'ts;bid.open;bid.high;bid.low;bid.close;bid.size;ask.open;ask.high;ask.low;ask.close;ask.size\n' +
    quote.map(([ms, bo, bh, bl, bc, bs, ao, ah, al, ac, as]) => `${(q0 + Number(ms)) / 1000};${bo / 10000};${bh / 10000};${bl / 10000};${bc / 10000};${bs};${ao / 10000};${ah / 10000};${al / 10000};${ac / 10000};${as}`).join('\n') + '\n');
  // a headerless minute file (klines-like arrays) of 2013-10-10 in JSON, with bar END times in UTC
  const trade10 = leanRows(path.join(spyMinute, '20131010_trade.zip'));
  const d10 = Date.UTC(2013, 9, 10) + 4 * 3600_000;
  fs.writeFileSync(path.join(datasets, 'klines.json'), JSON.stringify(trade10.map(([ms, o, h, l, c, v]) => [d10 + Number(ms) + 60_000, String(o / 10000), String(h / 10000), String(l / 10000), String(c / 10000), String(v), 'ignored'])));
  // daily Yahoo-like CSV of a new ticker (SPY's daily rows renamed), with an Adj Close column to ignore; in a directory
  const daily = leanRows(path.join(upstreamData, 'equity', 'usa', 'daily', 'spy.zip'));
  fs.mkdirSync(path.join(datasets, 'daily'));
  fs.writeFileSync(path.join(datasets, 'daily', 'zzz.csv'), 'Date,Open,High,Low,Close,Adj Close,Volume\n' + daily.map(([t, o, h, l, c, v]) => `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)},${o / 10000},${h / 10000},${l / 10000},${c / 10000},${(c / 10000) * 0.9},${v}`).join('\n') + '\n');
  fs.writeFileSync(path.join(datasets, 'daily', 'notes.md'), 'not a dataset');
  // a multi-symbol daily CSV with a ticker column (two tickers), dd.MM.yyyy dates
  fs.writeFileSync(path.join(datasets, 'multi.csv'), 'Ticker,Date,Open,High,Low,Close,Volume\n' + daily.slice(-3).flatMap(([t, o, h, l, c, v]) => ['AAA', 'BBB'].map((s) => `${s},${t.slice(6, 8)}.${t.slice(4, 6)}.${t.slice(0, 4)},${o / 10000},${h / 10000},${l / 10000},${c / 10000},${v}`)).join('\n') + '\n');
});
afterAll(() => {
  for (const d of [workspace, home, datasets]) fs.rmSync(d, { recursive: true, force: true });
});

describe('qc-lean data import', () => {
  test('CSV (wall clock), JSON (wrapper object) and Parquet (UTC timestamps) give the original LEAN minute file', () => {
    const target = dataFile('equity', 'usa', 'minute', 'spy', '20131008_trade.zip');
    const expected = readLeanCsv(path.join(spyMinute, '20131008_trade.zip'));
    const csv = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv'), '--ticker', 'SPY', '--resolution', 'Minute']);
    expect(csv.code, csv.out).toBe(0);
    expect(csv.stdout).toMatch(/Successfully imported 828 data points of SPY from 828 row\(s\) of 1 file\(s\)/);
    expect(readLeanCsv(target)).toEqual(expected);

    const json = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.json'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']);
    expect(json.code, json.out).toBe(0);
    expect(readLeanCsv(target)).toEqual(expected);

    const parquet = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.parquet'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']);
    expect(parquet.code, parquet.out).toBe(0);
    expect(parquet.stdout).toMatch(/Successfully imported 828 data points/);
    expect(readLeanCsv(target)).toEqual(expected);

    // merging the same rows again keeps the file identical
    const again = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv'), '--ticker', 'SPY', '--resolution', 'Minute']);
    expect(again.code, again.out).toBe(0);
    expect(readLeanCsv(target)).toEqual(expected);
  });

  test('quote bars from a semicolon CSV with Unix seconds; headerless JSON arrays with --columns and --bar-time end', () => {
    const quote = qc(['data', 'import', '--file', path.join(datasets, 'spy_quote.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--data-type', 'Quote']);
    expect(quote.code, quote.out).toBe(0);
    expect(readLeanCsv(dataFile('equity', 'usa', 'minute', 'spy', '20131009_quote.zip'))).toEqual(readLeanCsv(path.join(spyMinute, '20131009_quote.zip')));

    const klines = qc(['data', 'import', '--file', path.join(datasets, 'klines.json'), '--columns', 'time,open,high,low,close,volume', '--ticker', 'SPY', '--resolution', 'Minute', '--bar-time', 'end', '--timezone', 'UTC']);
    expect(klines.code, klines.out).toBe(0);
    expect(readLeanCsv(dataFile('equity', 'usa', 'minute', 'spy', '20131010_trade.zip'))).toEqual(readLeanCsv(path.join(spyMinute, '20131010_trade.zip')));
  });

  test('a directory of daily files: the ticker comes from the file name, Adj Close is ignored, a backtest reads the new ticker', () => {
    const r = qc(['data', 'import', '--file', path.join(datasets, 'daily'), '--resolution', 'Daily']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully imported 5849 data points of ZZZ from 5849 row\(s\) of 1 file\(s\)/);
    expect(readLeanCsv(dataFile('equity', 'usa', 'daily', 'zzz.zip'))).toEqual(readLeanCsv(path.join(upstreamData, 'equity', 'usa', 'daily', 'spy.zip')));

    const project = path.join(workspace, 'Zzz');
    expect(qc(['create-project', 'Zzz']).code).toBe(0);
    fs.writeFileSync(path.join(project, 'main.ts'), `
export class Zzz extends QCAlgorithm {
  private zzz!: QCSymbol;
  private bars = 0;
  initialize(): void {
    this.setStartDate(2013, 1, 2);
    this.setEndDate(2013, 12, 31);
    this.setCash(100000);
    this.zzz = this.addEquity('ZZZ', Resolution.Daily).symbol;
  }
  onData(data: Slice): void {
    this.bars++;
    if (!this.portfolio.invested) {
      this.setHoldings(this.zzz, 1);
      this.debug('Purchased ZZZ ' + data.bars.get(this.zzz).close);
    }
  }
  onEndOfAlgorithm(): void { this.debug('bars=' + this.bars); }
}
`);
    const b = qc(['backtest', 'Zzz']);
    expect(b.code, b.out).toBe(0);
    expect(b.stdout).toMatch(/Purchased ZZZ 146\.15/);
    expect(b.stdout).toMatch(/bars=252/);
    expect(b.stdout).toMatch(/Total Orders\s+1/);
  });

  test('a multi-symbol CSV with a ticker column and dd.MM.yyyy dates; --ticker overrides the column', () => {
    const r = qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully imported 6 data points of AAA, BBB from 6 row\(s\)/);
    const aaa = readLeanCsv(dataFile('equity', 'usa', 'daily', 'aaa.zip'));
    expect(aaa).toEqual(readLeanCsv(path.join(upstreamData, 'equity', 'usa', 'daily', 'spy.zip')).slice(-3));
    expect(readLeanCsv(dataFile('equity', 'usa', 'daily', 'bbb.zip'))).toEqual(aaa);
    const forced = qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--ticker', 'CCC']);
    expect(forced.code, forced.out).toBe(0);
    expect(forced.stdout).toMatch(/3 data points of CCC from 6 row\(s\)/); // the same 3 days of two tickers collapse into 3 bars
    expect(readLeanCsv(dataFile('equity', 'usa', 'daily', 'ccc.zip')).length).toBe(3);
  });

  test('errors: missing file, unknown format, bad --map, time zone, price scale, resolution', () => {
    expect(qc(['data', 'import', '--file', 'missing.csv', '--resolution', 'Daily']).stderr).toMatch(/Cannot find the file/);
    fs.writeFileSync(path.join(datasets, 'x.xlsx'), 'x');
    expect(qc(['data', 'import', '--file', path.join(datasets, 'x.xlsx'), '--resolution', 'Daily']).stderr).toMatch(/--format/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--map', 'close=Nope']).stderr).toMatch(/no column 'Nope'/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--timezone', 'Mars/Olympus']).stderr).toMatch(/not an IANA time zone/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--price-scale', '-1']).stderr).toMatch(/--price-scale/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Weekly']).stderr).toMatch(/Invalid value for '--resolution'/);
  });
});
