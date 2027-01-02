/**
 * `quantlean data import`: CSV / JSON / Parquet datasets → LEAN zip files through LeanDataWriter in wasm. The round trip
 * (LEAN zip → common format → import) must give the original rows byte for byte; a backtest reads an imported ticker
 * that has no map/factor files. The parsers are also tested on their own (no engine).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import zlib from 'node:zlib';
import { parquetWriteFile } from 'hyparquet-writer';
import { readLeanCsv, readZipEntries } from '../../lib/live/zip.mjs';
import { sessionAt, zonePlausibility, zoneWarning, parseTime, parseWithFormat, readCsv, readJson, readTable, readBatches, resolveRoles, inferKind, inferTickType, convertRows, parseColumnMap, parseColumnList, dedupeByTime, listImportFiles, detectFormat, detectCompression, localDayRuns, runImportJob } from '../../lib/data/import.mjs';
import { readXlsxRows, isDateFormat, columnIndex, WallClock } from '../../lib/data/xlsx.mjs';
import { writeXlsx } from './helpers/xlsx-writer.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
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
  test('round 112: a date written as the integer yyyyMMdd (an int column of Parquet or JSON, a number cell of a workbook) reads like its string form, not as Unix seconds of 1970', () => {
    const plusTwo = { toUtc: (ms) => ms - 2 * 3600_000 };
    // the string form was a calendar date, the same digits as a number were 20131008 seconds after the epoch (1970-08-22)
    expect(parseTime(20131008, utc)).toBe(parseTime('20131008', utc));
    expect(parseTime(20131008, utc)).toBe(Date.UTC(2013, 9, 8));
    expect(parseTime(20131008, plusTwo)).toBe(Date.UTC(2013, 9, 7, 22)); // a wall clock, through --timezone like the string
    expect(parseTime(20131008093100, utc)).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(parseTime(20131008093100n, plusTwo)).toBe(Date.UTC(2013, 9, 8, 7, 31));
    expect(parseTime(19980102, utc)).toBe(Date.UTC(1998, 0, 2));
    // an impossible calendar value in the date range is the row's error, as for the string
    expect(() => parseTime(20131308, utc)).toThrow(/not a valid date/);
    // Unix times keep their meaning: seconds, milliseconds, microseconds (none of them has 8 or 14 digits in the date ranges)
    expect(parseTime(1381238400, utc)).toBe(Date.UTC(2013, 9, 8, 13, 20));
    expect(parseTime(1381238400000, utc)).toBe(Date.UTC(2013, 9, 8, 13, 20));
    expect(parseTime(1381238400000000, utc)).toBe(Date.UTC(2013, 9, 8, 13, 20));
    expect(parseTime(99999999, utc)).toBe(99999999_000); // eight digits outside 1900..2100: seconds of 1973
  });
  test('an impossible calendar value is an error, not a roll-over into another day (a corrupt row must not land as a bar of another day)', () => {
    // Date.UTC(2013, 12, 45) is 2014-02-14 and 25:61 is the next morning: the parsers used to hand such rows to the writer in silence
    for (const bad of ['2013-13-08', '2013-02-30', '2013-10-08 25:00', '2013-10-08 09:60', '2013-10-08T09:31:61Z', '20131308', '20131008 24:00', '32.10.2013', '13/32/2013', '2013-00-08', '2013-10-00']) {
      expect(() => parseTime(bad, utc), bad).toThrow(/not a valid date|out of range/);
    }
    expect(() => parseWithFormat('30.02.2013', 'dd.MM.yyyy')).toThrow(/not a valid date|out of range/);
    // the edges stay valid
    expect(parseTime('2012-02-29', utc)).toBe(Date.UTC(2012, 1, 29));
    expect(parseTime('2013-10-08 23:59:59', utc)).toBe(Date.UTC(2013, 9, 8, 23, 59, 59));
    expect(parseTime('2013-12-31T00:00:00Z', utc)).toBe(Date.UTC(2013, 11, 31));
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
    // a price (or bid/ask) column without bars at a bar resolution is a bar of one price, never a tick: LEAN's writer has no
    // tick layout for Second..Daily files, and the engine failed with "LeanData.GenerateLine has not yet been implemented for
    // security type: Equity at resolution: Minute" on such a file
    expect(inferKind(resolveRoles(['timestamp', 'bid', 'ask']), { resolution: 'Minute' })).toBe('quoteBars');
    expect(inferKind(resolveRoles(['timestamp', 'price', 'size']), { resolution: 'Minute' })).toBe('tradeBars');
    expect(inferKind(resolveRoles(['timestamp', 'price', 'size']), { resolution: 'Daily' })).toBe('tradeBars');
    expect(inferKind(resolveRoles(['timestamp', 'bid', 'ask']), { resolution: 'Tick' })).toBe('ticks');
    expect(inferKind(resolveRoles(['timestamp', 'oi']), { resolution: 'Minute' })).toBe('ticks'); // open interest lines exist at every resolution
    // the tick type of the file follows the columns when --data-type is not given: quote ticks used to land in a _trade.zip
    expect(inferTickType(resolveRoles(['timestamp', 'bid', 'ask']), 'ticks')).toBe('Quote');
    expect(inferTickType(resolveRoles(['timestamp', 'price', 'size']), 'ticks')).toBe('Trade');
    expect(inferTickType(resolveRoles(['timestamp', 'oi']), 'ticks')).toBe('OpenInterest');
    expect(inferTickType(resolveRoles(['timestamp', 'bid', 'ask']), 'ticks', 'Trade')).toBe('Trade');
    expect(inferTickType(resolveRoles(['timestamp', 'bid', 'ask']), 'quoteBars')).toBe('Quote');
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
  test('duplicates, file listing, formats and compression', () => {
    expect(dedupeByTime([{ time: 1, v: 'a' }, { time: 1, v: 'b' }, { time: 2, v: 'c' }])).toEqual([{ time: 1, v: 'b' }, { time: 2, v: 'c' }]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-'));
    for (const n of ['b.csv', 'a.parquet', 'c.csv.gz', 'd.jsonl', 'e.xlsx', 'readme.md', 'f.parquet.gz']) fs.writeFileSync(path.join(dir, n), 'x');
    expect(listImportFiles(dir).map((f) => path.basename(f))).toEqual(['a.parquet', 'b.csv', 'c.csv.gz', 'd.jsonl', 'e.xlsx']);
    expect(() => listImportFiles(path.join(dir, 'missing.csv'))).toThrow(/Cannot find/);
    expect(detectFormat('x.jsonl')).toBe('jsonl');
    expect(detectFormat('x.ndjson.gz')).toBe('jsonl');
    expect(detectFormat('x.csv.gz')).toBe('csv');
    expect(detectFormat('x.xlsm')).toBe('xlsx');
    expect(detectCompression('x.csv.gz')).toBe('gzip');
    expect(detectCompression('x.csv')).toBe(null);
    expect(() => detectFormat('x.xlsx.gz')).toThrow(/gzip is supported for text files/);
    expect(() => detectFormat('x.xls')).toThrow(/--format/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('data import: streaming readers', () => {
  let dir;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-stream-')); });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const collect = async (file, options) => { const out = []; for await (const b of readBatches(file, options)) out.push(b); return out; };

  test('gzipped CSV and JSONL stream line by line in batches; quoted newlines survive chunk boundaries', async () => {
    const lines = ['time,close,note'];
    for (let i = 0; i < 2500; i++) lines.push(`${1381238400 + i * 60},${i},"line\nbreak ${i}"`);
    fs.writeFileSync(path.join(dir, 'a.csv.gz'), zlib.gzipSync(lines.join('\n') + '\n'));
    const batches = await collect(path.join(dir, 'a.csv.gz'), { batchRows: 1000 });
    expect(batches.map((b) => b.rows.length)).toEqual([1000, 1000, 500]);
    expect(batches[0].columns).toEqual(['time', 'close', 'note']);
    expect(batches[2].rows[499]).toEqual(['1381388340', '2499', 'line\nbreak 2499']);
    fs.writeFileSync(path.join(dir, 'a.jsonl.gz'), zlib.gzipSync('{"time":1,"close":2}\n\n{"time":3,"close":4,"volume":5}\n'));
    const t = await readTable(path.join(dir, 'a.jsonl.gz'));
    expect(t).toEqual({ format: 'jsonl', columns: ['time', 'close', 'volume'], rows: [[1, 2, undefined], [3, 4, 5]] });
    fs.writeFileSync(path.join(dir, 'bad.jsonl'), '{"time":1}\n{oops\n');
    await expect(readTable(path.join(dir, 'bad.jsonl'))).rejects.toThrow(/Invalid JSON on line 2/);
  });

  test('a JSON array streams element by element (pretty printed, brackets inside strings); NDJSON and wrapper objects under .json', async () => {
    const arr = Array.from({ length: 2505 }, (_, i) => ({ time: i, close: i / 10, note: 'a]b}c"\\' }));
    fs.writeFileSync(path.join(dir, 'arr.json'), JSON.stringify(arr, null, 2));
    const batches = await collect(path.join(dir, 'arr.json'), { batchRows: 1000 });
    expect(batches.map((b) => b.rows.length)).toEqual([1000, 1000, 505]);
    expect(batches[0].rows[0]).toEqual([0, 0, 'a]b}c"\\']);
    expect(batches[2].rows[504][0]).toBe(2504);
    fs.writeFileSync(path.join(dir, 'arrays.json'), '[[1,2],\n[3,4]]');
    expect((await readTable(path.join(dir, 'arrays.json'), { columns: ['time', 'close'] })).rows).toEqual([[1, 2], [3, 4]]);
    await expect(readTable(path.join(dir, 'arrays.json'))).rejects.toThrow(/--columns/);
    fs.writeFileSync(path.join(dir, 'nd.json'), '{"time":1,"close":2}\n{"time":3,"close":4}\n');
    expect((await readTable(path.join(dir, 'nd.json'))).rows).toEqual([[1, 2], [3, 4]]);
    fs.writeFileSync(path.join(dir, 'wrap.json'), '{\n  "status": "ok",\n  "result": [{"time":1,"close":2}]\n}');
    expect((await readTable(path.join(dir, 'wrap.json'))).rows).toEqual([[1, 2]]);
    fs.writeFileSync(path.join(dir, 'prim.json'), '[1,2,3]');
    await expect(readTable(path.join(dir, 'prim.json'))).rejects.toThrow(/primitives/);
    fs.writeFileSync(path.join(dir, 'open.json'), '[{"time":1}');
    await expect(readTable(path.join(dir, 'open.json'))).rejects.toThrow(/not closed/);
  });

  test('Excel: sheets, shared/inline strings, date styles (built-in and custom), ISO date cells, gaps, --sheet', async () => {
    const file = path.join(dir, 't.xlsx');
    writeXlsx(file, [
      { name: 'Hidden', rows: [['x']], hidden: true },
      { name: 'Prices', rows: [['Date', 'Close', 'Note', 'Flag'], [new Date(Date.UTC(2013, 9, 8, 9, 31)), 167.5, 'a & b <c>', true], null, [{ iso: '2013-10-08T09:32:00' }, 168, { inline: 'inl' }, false], [{ customDate: new Date(Date.UTC(2013, 9, 8, 9, 33)) }, 169, null, null], [null, null, null, null]] },
      { name: 'Other', rows: [['a', 'b'], [1, 2]] },
    ]);
    const rows = [];
    for await (const r of readXlsxRows(file)) rows.push(r);
    expect(rows.length).toBe(6); // header, data, gap, data, data, empty
    expect(rows[0]).toEqual(['Date', 'Close', 'Note', 'Flag']);
    expect(rows[1][0]).toBeInstanceOf(WallClock);
    expect(rows[1][0].localMs).toBe(Date.UTC(2013, 9, 8, 9, 31));
    expect(rows[1].slice(1)).toEqual([167.5, 'a & b <c>', true]);
    expect(rows[2]).toEqual([]);
    expect(rows[3][0].localMs).toBe(Date.UTC(2013, 9, 8, 9, 32));
    expect(rows[3].slice(1)).toEqual([168, 'inl', false]);
    expect(rows[4][0].localMs).toBe(Date.UTC(2013, 9, 8, 9, 33));
    const table = await readTable(file);
    expect(table.columns).toEqual(['Date', 'Close', 'Note', 'Flag']);
    expect(table.rows.length).toBe(3); // empty rows are skipped
    expect((await readTable(file, { sheet: 'other' })).rows).toEqual([[1, 2]]);
    expect((await readTable(file, { sheet: '3' })).columns).toEqual(['a', 'b']);
    await expect(readTable(file, { sheet: 'Nope' })).rejects.toThrow(/no sheet 'Nope' \(sheets: Hidden, Prices, Other\)/);
    expect(parseTime(rows[1][0], { toUtc: (ms) => ms + 4 * 3600_000 })).toBe(Date.UTC(2013, 9, 8, 13, 31));
    expect(isDateFormat('yyyy-mm-dd hh:mm:ss')).toBe(true);
    expect(isDateFormat('[$-409]d-mmm-yy;@')).toBe(true);
    expect(isDateFormat('0.00')).toBe(false);
    expect(isDateFormat('"Date:" 0')).toBe(false);
    expect(isDateFormat('General')).toBe(false);
    expect(columnIndex('A1')).toBe(0);
    expect(columnIndex('AB12')).toBe(27);
  });
});

// ---- the write policy of --overwrite (the engine faked) ------------------------------------------------------------------

describe('data import: the write policy of --overwrite (round 112)', () => {
  let dir;
  beforeAll(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-policy-')); });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** the engine's two exports as the job sees them, recording every WriteData call: [policy, first time, last time, count] */
  const fakeEngine = (dataTimeZone = 'America/New_York') => {
    const writes = [];
    const exports = {
      SymbolInfo: (json) => { const { value, market, securityType } = JSON.parse(json); return JSON.stringify({ value, id: `${value} R735QTJ8XC9X`, market, securityType, dataTimeZone, exchangeTimeZone: dataTimeZone }); },
      WriteData: (json, values) => {
        const { writePolicy, symbol } = JSON.parse(json);
        const count = values.length / 7;
        writes.push({ symbol: symbol.value, policy: writePolicy, first: new Date(values[0]).toISOString(), last: new Date(values[(count - 1) * 7]).toISOString(), count });
        return JSON.stringify({ count, first: '', last: '', path: `${symbol.value}.zip` });
      },
    };
    return { exports, writes };
  };
  const job = (files, options, engine) => runImportJob({ exports: engine.exports, log: () => {}, import: { files, securityType: 'Equity', market: 'usa', ...options } });

  test('localDayRuns: consecutive records of one calendar day of the data time zone, with one zone lookup per day', () => {
    const ny = (y, m, d, h, mi) => Date.UTC(y, m - 1, d, h + 4, mi); // EDT wall clock → UTC
    const records = [ny(2013, 10, 7, 9, 31), ny(2013, 10, 7, 16, 0), ny(2013, 10, 7, 23, 59), ny(2013, 10, 8, 0, 0), ny(2013, 10, 8, 9, 31), ny(2013, 10, 10, 9, 31)].map((time) => ({ time }));
    const runs = [...localDayRuns(records, 'America/New_York')];
    expect(runs.map(([day, s, e]) => [new Date(day * 86_400_000).toISOString().slice(0, 10), s, e])).toEqual([['2013-10-07', 0, 3], ['2013-10-08', 3, 5], ['2013-10-10', 5, 6]]);
    // in UTC the same instants fall on the next day from 20:00 New York
    expect([...localDayRuns(records, 'UTC')].map(([, s, e]) => [s, e])).toEqual([[0, 2], [2, 5], [5, 6]]);
    expect([...localDayRuns([], 'UTC')]).toEqual([]);
  });

  test('daily: two files of one ticker replace the existing file once, then merge into what the job wrote (the second file used to wipe the first)', async () => {
    const a = path.join(dir, 'zzz-2013.csv'); const b = path.join(dir, 'zzz-2014.csv');
    fs.writeFileSync(a, 'date,open,high,low,close,volume\n2013-10-07,1,2,0.5,1.5,10\n2013-10-08,1,2,0.5,1.6,20\n');
    fs.writeFileSync(b, 'date,open,high,low,close,volume\n2014-01-02,1,2,0.5,1.7,30\n');
    const engine = fakeEngine();
    const summary = await job([a, b], { ticker: 'ZZZ', resolution: 'Daily', overwrite: true }, engine);
    expect(summary.points).toBe(3);
    expect(engine.writes.map((w) => w.policy)).toEqual(['Overwrite', 'Merge']);
    // without --overwrite every write merges
    const merging = fakeEngine();
    await job([a, b], { ticker: 'ZZZ', resolution: 'Daily' }, merging);
    expect(merging.writes.map((w) => w.policy)).toEqual(['Merge', 'Merge']);
    // two tickers: each replaces its own file once
    const two = fakeEngine();
    await job([a, b], { resolution: 'Daily', overwrite: true }, two); // the ticker comes from the file name
    expect(two.writes.map((w) => `${w.symbol}:${w.policy}`)).toEqual(['ZZZ-2013:Overwrite', 'ZZZ-2014:Overwrite']);
  });

  test('minute: every calendar day of the data time zone is replaced the first time the job writes it, whatever the batch it comes in (a day of a later batch used to merge into the stale rows)', async () => {
    const file = path.join(dir, 'spy_minute.csv');
    const rows = [];
    for (const day of ['2013-10-07', '2013-10-08', '2013-10-09']) for (let i = 0; i < 4; i++) rows.push(`${day} 09:${31 + i}:00,1,2,0.5,1.5,10`);
    fs.writeFileSync(file, 'time,open,high,low,close,volume\n' + rows.join('\n') + '\n');
    // batches of 4 rows: one day per batch
    let engine = fakeEngine();
    await job([file], { ticker: 'SPY', resolution: 'Minute', overwrite: true, batchRows: 4 }, engine);
    expect(engine.writes.map((w) => `${w.first.slice(0, 10)}:${w.policy}`)).toEqual(['2013-10-07:Overwrite', '2013-10-08:Overwrite', '2013-10-09:Overwrite']);
    // batches of 3 rows: a batch spanning two days splits where the policy changes, and a day seen before merges
    engine = fakeEngine();
    await job([file], { ticker: 'SPY', resolution: 'Minute', overwrite: true, batchRows: 3 }, engine);
    expect(engine.writes.map((w) => `${w.first.slice(0, 10)}..${w.last.slice(0, 10)}:${w.policy}:${w.count}`)).toEqual([
      '2013-10-07..2013-10-07:Overwrite:3', // rows 1-3 of the 7th
      '2013-10-07..2013-10-07:Merge:1', '2013-10-08..2013-10-08:Overwrite:2', // row 4 of the 7th merges, the 8th starts
      '2013-10-08..2013-10-08:Merge:2', '2013-10-09..2013-10-09:Overwrite:1',
      '2013-10-09..2013-10-09:Merge:3',
    ]);
    // the bars of the late evening New York are the next UTC day: the day is the data time zone's, not UTC's
    fs.writeFileSync(path.join(dir, 'evening.csv'), 'time,open,high,low,close,volume\n2013-10-07 19:59:00,1,2,0.5,1.5,10\n2013-10-07 20:00:00,1,2,0.5,1.5,10\n2013-10-08 04:00:00,1,2,0.5,1.5,10\n');
    engine = fakeEngine();
    await job([path.join(dir, 'evening.csv')], { ticker: 'SPY', resolution: 'Minute', overwrite: true, batchRows: 50_000 }, engine);
    expect(engine.writes.map((w) => `${w.policy}:${w.count}`)).toEqual(['Overwrite:3']); // two days, both new, one call
    // a UTC data time zone (crypto) counts the days in UTC
    engine = fakeEngine('UTC');
    await job([path.join(dir, 'evening.csv')], { ticker: 'BTCUSD', resolution: 'Minute', overwrite: true, batchRows: 1 }, engine);
    expect(engine.writes.map((w) => `${w.first.slice(0, 10)}:${w.policy}`)).toEqual(['2013-10-07:Overwrite', '2013-10-07:Merge', '2013-10-08:Overwrite']);
  });
});

describe('data import: the plausibility of the time zone (round 115)', () => {
  // the US equity day as the market hours database and SymbolInfo give it: pre-market 00:00..09:30, the session 09:30..16:00,
  // post-market 16:00..20:00 and 21:00..24:00 (a trading day of 23 hours: a count of bars in it tells nothing, the volume does)
  const seg = (start, end, state) => ({ start, end, state });
  const day = [seg(0, 240, 'extended'), seg(240, 570, 'extended'), seg(570, 960, 'market'), seg(960, 1200, 'extended'), seg(1260, 1440, 'extended')];
  const hours = Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((d) => [d, day]));
  const info = { exchangeTimeZone: 'America/New_York', dataTimeZone: 'America/New_York', marketHours: hours };
  // 2013-10-08, a Tuesday under EDT (New York = UTC−4): the regular bars start 09:30..15:59 and carry the volume, the
  // pre- and post-market bars of 04:00..09:29 and 16:00..19:59 a trickle
  const regular = Array.from({ length: 390 }, (_, i) => ({ time: Date.UTC(2013, 9, 8, 13, 30) + i * 60_000, volume: 1000 }));
  const whole = Array.from({ length: 960 }, (_, i) => { const t = Date.UTC(2013, 9, 8, 8, 0) + i * 60_000; return { time: t, volume: i >= 330 && i < 720 ? 1000 : 20 }; });
  const shift = (records, hours) => records.map((r) => ({ ...r, time: r.time + hours * 3600_000 }));
  test('sessionAt: the exchange weekday and minute of the day against the segments', () => {
    expect(sessionAt(Date.UTC(2013, 9, 8, 13, 30), 'America/New_York', hours)).toBe('market');    // 09:30 New York
    expect(sessionAt(Date.UTC(2013, 9, 8, 13, 29), 'America/New_York', hours)).toBe('extended');  // 09:29, pre-market
    expect(sessionAt(Date.UTC(2013, 9, 8, 20, 0), 'America/New_York', hours)).toBe('extended');   // 16:00, post-market
    expect(sessionAt(Date.UTC(2013, 9, 9, 0, 30), 'America/New_York', hours)).toBeNull();         // 20:30, closed
    expect(sessionAt(Date.UTC(2013, 9, 6, 15, 0), 'America/New_York', hours)).toBeNull();         // a Sunday
    expect(sessionAt(Date.UTC(2013, 11, 10, 15, 0), 'America/New_York', hours)).toBe('market');   // 10:00 under EST
  });
  test('zonePlausibility: the volume inside the regular session under the zone used and under each candidate', () => {
    // a regular-hours file read right: all of it; read as UTC (09:30 → 05:30 New York) 150 bars of 390 are in the session
    expect(zonePlausibility(regular, info, 'America/New_York', ['UTC', 'Europe/Moscow'])).toEqual({ total: 390, weighted: true, weight: 390_000, inside: 390_000, candidates: [{ zone: 'UTC', inside: 150_000 }, { zone: 'Europe/Moscow', inside: 0 }] });
    // the whole day read right: the session's 390,000 of 401,400
    expect(zonePlausibility(whole, info, 'America/New_York', ['UTC'])).toEqual({ total: 960, weighted: true, weight: 401_400, inside: 390_000, candidates: [{ zone: 'UTC', inside: 150_000 + 240 * 20 }] });
    // written in Moscow (UTC+4: eight hours ahead of New York) and read as New York: only a trickle in the session; Moscow reads all of it back
    const moscow = shift(whole, 8);
    expect(zonePlausibility(moscow, info, 'America/New_York', ['America/New_York', 'UTC', 'Europe/Moscow'])).toEqual({ total: 960, weighted: true, weight: 401_400, inside: 240 * 20, candidates: [{ zone: 'UTC', inside: 150_000 + 240 * 20 }, { zone: 'Europe/Moscow', inside: 390_000 }] }); // the zone in use is not a candidate of itself
    // no sizes in the file: every bar weighs one
    expect(zonePlausibility(regular.map(({ time }) => ({ time })), info, 'America/New_York', ['UTC'])).toEqual({ total: 390, weighted: false, weight: 390, inside: 390, candidates: [{ zone: 'UTC', inside: 150 }] });
    expect(zonePlausibility(regular, info, 'America/New_York', [], 100).total).toBe(100); // the sample limit
  });
  test('zoneWarning: a file off its zone is named with the zone that fits; a UTC export read as New York too; a right file, instants, daily and always open markets are left alone', () => {
    const warn = (records, zone, candidates, extra = {}) => zoneWarning({ symbol: 'SPY', resolution: 'Minute', zone, wallClock: records.length, total: records.length, alwaysOpen: false, plausibility: zonePlausibility(records, info, zone, candidates), ...extra });
    // the whole day written in Moscow, read as New York; Moscow puts the volume back into the session
    expect(warn(shift(whole, 8), 'America/New_York', ['America/New_York', 'UTC', 'Europe/Moscow']))
      .toBe('1% of the SPY volume in the 960 minute bars checked falls inside the regular trading hours of the exchange when their times are read as a wall clock of America/New_York; read as Europe/Moscow, 97% does: if the file is in that zone, pass --timezone Europe/Moscow. A backtest drops the bars outside the regular session unless the subscription asks for extended market hours');
    // the same on a machine elsewhere: no candidate fits, the times are left to the user
    expect(warn(shift(whole, 8), 'America/New_York', ['America/New_York', 'UTC', 'America/Los_Angeles']))
      .toBe('1% of the SPY volume in the 960 minute bars checked falls inside the regular trading hours of the exchange when their times are read as a wall clock of America/New_York; no other likely zone (UTC 39%, America/Los_Angeles 0%) places it there either: check the times of the file. A backtest drops the bars outside the regular session unless the subscription asks for extended market hours');
    // regular hours exported in UTC (13:30..20:00) and read as New York: the afternoon's volume sits after the close
    expect(warn(shift(regular, 4), 'America/New_York', ['America/New_York', 'UTC']))
      .toBe('38% of the SPY volume in the 390 minute bars checked falls inside the regular trading hours of the exchange when their times are read as a wall clock of America/New_York; read as UTC, 100% does: if the file is in that zone, pass --timezone UTC. A backtest drops the bars outside the regular session unless the subscription asks for extended market hours');
    // a file without sizes: the bars are counted
    expect(warn(shift(regular, 8).map(({ time }) => ({ time })), 'America/New_York', ['Europe/Moscow']))
      .toBe('0% of the 390 SPY minute bars checked fall inside the regular trading hours of the exchange when their times are read as a wall clock of America/New_York; read as Europe/Moscow, 100% do: if the file is in that zone, pass --timezone Europe/Moscow. A backtest drops the bars outside the regular session unless the subscription asks for extended market hours');
    // right files: the regular session alone, and the whole day with its pre- and post-market bars (LEAN's own minute files)
    expect(warn(regular, 'America/New_York', ['UTC', 'Europe/Moscow'])).toBeNull();
    expect(warn(whole, 'America/New_York', ['UTC', 'Europe/Moscow'])).toBeNull();
    // instants (Unix time, offsets): no zone was applied, nothing to blame on it
    expect(warn(shift(whole, 8), 'America/New_York', ['Europe/Moscow'], { wallClock: 0 })).toBeNull();
    // a daily file has no session to miss; an always open market has no session
    expect(warn(shift(whole, 8), 'America/New_York', ['Europe/Moscow'], { resolution: 'Daily' })).toBeNull();
    expect(warn(shift(whole, 8), 'UTC', ['Europe/Moscow'], { alwaysOpen: true })).toBeNull();
    // too few bars
    expect(warn(shift(whole, 8).slice(0, 10), 'America/New_York', ['Europe/Moscow'])).toBeNull();
  });
});

// ---- end to end through the CLI and the engine ---------------------------------------------------------------------------

let workspace;
let home;
let datasets;
const qc = (args, opts = {}) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: opts.cwd ?? workspace, env: { ...process.env, QUANTLEAN_HOME: home, ...(opts.env ?? {}) }, encoding: 'utf8', timeout: 10 * 60 * 1000 });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
};
const leanRows = (zip) => readLeanCsv(zip).map((l) => l.split(','));
const dataFile = (...p) => path.join(workspace, 'data', ...p);

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-ws-'));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-home-'));
  datasets = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-import-ds-'));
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

describe('quantlean data import', () => {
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
    // New York wall clock read as New York: the session check has nothing to say
    expect(again.out).not.toMatch(/regular trading hours/);
  });

  test('round 115: a file written in the machine\'s own zone and read as the data zone is named, with the zone that would place its bars in the session; --timezone with that zone imports it right', () => {
    // the same minute bars of 2013-10-08 with their times written in Moscow time (UTC+4 then, New York UTC−4: 8 hours ahead),
    // as a terminal on a machine in Moscow exports them
    const rows = fs.readFileSync(path.join(datasets, 'spy_minute.csv'), 'utf8').trim().split('\n');
    const shifted = rows.slice(1).map((l) => { const [t, ...rest] = l.split(','); const ms = Date.parse(t.replace(' ', 'T') + 'Z') + 8 * 3600_000; return [new Date(ms).toISOString().slice(0, 19).replace('T', ' '), ...rest].join(','); });
    fs.writeFileSync(path.join(datasets, 'spy_minute_moscow.csv'), rows[0] + '\n' + shifted.join('\n') + '\n');
    const target = dataFile('equity', 'usa', 'minute', 'spy', '20131008_trade.zip');
    const expected = readLeanCsv(path.join(spyMinute, '20131008_trade.zip'));
    // read as New York by default, on a machine in Moscow: the bars land 12:00..03:59 New York, the session's volume after the close
    const wrong = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute_moscow.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite'], { env: { TZ: 'Europe/Moscow' } });
    expect(wrong.code, wrong.out).toBe(0);
    expect(wrong.stderr).toMatch(/Warning: 0% of the SPY volume in the 828 minute bars checked falls inside the regular trading hours of the exchange when their times are read as a wall clock of America\/New_York; read as Europe\/Moscow, 88% does: if the file is in that zone, pass --timezone Europe\/Moscow/);
    expect(readLeanCsv(target)).not.toEqual(expected);
    // the zone the warning names
    const right = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute_moscow.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite', '--timezone', 'Europe/Moscow'], { env: { TZ: 'Europe/Moscow' } });
    expect(right.code, right.out).toBe(0);
    expect(right.out).not.toMatch(/regular trading hours/);
    expect(readLeanCsv(target)).toEqual(expected);
    // on a machine elsewhere the machine's zone is not the answer, and the check says so instead of guessing
    const elsewhere = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute_moscow.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite'], { env: { TZ: 'America/Los_Angeles' } });
    expect(elsewhere.code, elsewhere.out).toBe(0);
    expect(elsewhere.stderr).toMatch(/Warning: 0% of the SPY volume in the 828 minute bars checked .* read as a wall clock of America\/New_York; no other likely zone \(UTC 38%, America\/Los_Angeles 0%\) places it there either: check the times of the file/);
    // the file is put back as the other tests expect it
    const restore = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']);
    expect(restore.code, restore.out).toBe(0);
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

  test('other asset classes: a crypto trade file, a forex quote file and a futures contract (root plus expiry code) land in their LEAN folders and a backtest reads them', () => {
    const iso = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
    const day = (y, m, d) => Date.UTC(y, m - 1, d);
    const btc = readLeanCsv(path.join(upstreamData, 'crypto', 'coinbase', 'minute', 'btcusd', '20161007_trade.zip'));
    fs.writeFileSync(path.join(datasets, 'btcusd.csv'), 'time,open,high,low,close,volume\n' + btc.map((l) => { const [ms, ...rest] = l.split(','); return `${iso(day(2016, 10, 7) + Number(ms))},${rest.join(',')}`; }).join('\n') + '\n');
    const fx = readLeanCsv(path.join(upstreamData, 'forex', 'oanda', 'minute', 'eurusd', '20140501_quote.zip'));
    fs.writeFileSync(path.join(datasets, 'eurusd.csv'), 'time,bidopen,bidhigh,bidlow,bidclose,bidsize,askopen,askhigh,asklow,askclose,asksize\n' + fx.map((l) => { const [ms, ...rest] = l.split(','); return `${iso(day(2014, 5, 1) + Number(ms))},${rest.join(',')}`; }).join('\n') + '\n');
    const es = readZipEntries(path.join(upstreamData, 'future', 'cme', 'minute', 'es', '20131007_trade.zip'))['20131007_es_minute_trade_201312.csv'].toString('utf8').split('\n').filter(Boolean);
    fs.writeFileSync(path.join(datasets, 'es20z13.csv'), 'time,open,high,low,close,volume\n' + es.map((l) => { const [ms, ...rest] = l.split(','); return `${iso(day(2013, 10, 7) + Number(ms))},${rest.join(',')}`; }).join('\n') + '\n');

    const crypto = qc(['data', 'import', '--file', path.join(datasets, 'btcusd.csv'), '--security-type', 'Crypto', '--market', 'coinbase', '--resolution', 'Minute', '--ticker', 'BTCUSD']);
    expect(crypto.code, crypto.out).toBe(0);
    expect(crypto.stdout).toMatch(/Successfully imported 1419 data points of BTCUSD/);
    expect(readLeanCsv(dataFile('crypto', 'coinbase', 'minute', 'btcusd', '20161007_trade.zip'))).toEqual(btc);
    const forex = qc(['data', 'import', '--file', path.join(datasets, 'eurusd.csv'), '--security-type', 'Forex', '--market', 'oanda', '--resolution', 'Minute', '--ticker', 'EURUSD']);
    expect(forex.code, forex.out).toBe(0);
    expect(forex.stdout).toMatch(/Successfully imported 1363 data points of EURUSD/);
    const numbers = (lines) => lines.map((l) => l.split(',').map(Number)); // the writer drops trailing zeros of a price
    expect(numbers(readLeanCsv(dataFile('forex', 'oanda', 'minute', 'eurusd', '20140501_quote.zip')))).toEqual(numbers(fx));
    // a futures contract: the ticker is LEAN's contract form, root plus expiry code; the file is the root's, the entry the contract's
    const future = qc(['data', 'import', '--file', path.join(datasets, 'es20z13.csv'), '--security-type', 'Future', '--market', 'cme', '--resolution', 'Minute', '--ticker', 'ES20Z13']);
    expect(future.code, future.out).toBe(0);
    expect(future.stdout).toMatch(/Successfully imported 1344 data points of ES20Z13/);
    expect(fs.existsSync(dataFile('future', 'cme', 'minute', 'es20z13'))).toBe(false); // the first version wrote a canonical "/ES20Z13" folder
    const entries = readZipEntries(dataFile('future', 'cme', 'minute', 'es', '20131007_trade.zip'));
    expect(Object.keys(entries)).toEqual(['20131007_es_minute_trade_201312.csv']);
    expect(Buffer.from(entries['20131007_es_minute_trade_201312.csv']).toString('utf8').split('\n').filter(Boolean)).toEqual(es);

    // a backtest over the imported crypto day and the imported contract
    expect(qc(['create-project', 'Imported']).code).toBe(0);
    fs.writeFileSync(path.join(workspace, 'Imported', 'main.ts'), `
export class Imported extends QCAlgorithm {
  private btc!: QCSymbol; private es!: QCSymbol; private btcBars = 0; private esBars = 0;
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2016, 10, 7); this.setCash(100000);
    this.btc = this.addCrypto('BTCUSD', Resolution.Minute, Market.Coinbase).symbol;
    this.es = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, new Date(Date.UTC(2013, 11, 20))), Resolution.Minute).symbol;
  }
  onData(data: Slice): void {
    if (data.bars.containsKey(this.btc)) { this.btcBars++; if (this.btcBars === 1) this.debug('first BTC ' + data.bars.get(this.btc).close + ' at ' + this.time.toISOString()); }
    if (data.bars.containsKey(this.es)) { this.esBars++; if (this.esBars === 1) this.debug('first ES ' + data.bars.get(this.es).close + ' at ' + this.time.toISOString()); }
  }
  onEndOfAlgorithm(): void { this.debug('bars btc=' + this.btcBars + ' es=' + this.esBars); }
}
`);
    const b = qc(['backtest', 'Imported']);
    expect(b.code, b.out).toBe(0);
    // times are the algorithm's (New York): the first UTC minute of the crypto day is 20:01 the evening before, the contract's
    // first bar comes at the Chicago open (the rows before it are outside the session); the contract is filled forward to its expiry
    expect(b.stdout).toMatch(/first BTC 611\.9 at 2016-10-06T20:01:00/);
    expect(b.stdout).toMatch(/first ES 1669\.5 at 2013-10-07T09:31:00/);
    expect(b.stdout).toMatch(/bars btc=1680 es=24195/);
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

  test('gzipped CSV, JSONL and Excel give the same minute file; small --batch-rows writes in several merges; --verbose shows progress', () => {
    const target = dataFile('equity', 'usa', 'minute', 'spy', '20131008_trade.zip');
    const expected = readLeanCsv(path.join(spyMinute, '20131008_trade.zip'));
    const csv = fs.readFileSync(path.join(datasets, 'spy_minute.csv'), 'utf8');
    fs.writeFileSync(path.join(datasets, 'spy_minute.csv.gz'), zlib.gzipSync(csv));
    const gz = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv.gz'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite', '--batch-rows', '100', '--verbose']);
    expect(gz.code, gz.out).toBe(0);
    expect(readLeanCsv(target)).toEqual(expected);
    expect(gz.stdout).toMatch(/data import: spy_minute\.csv\.gz: reading \([\d.]+ KB, gzip, csv\)/);
    expect(gz.stdout).toMatch(/data import: spy_minute\.csv\.gz: columns Date Time, Open, High, Low, Close, Volume; trade bars \(time=Date Time/);
    expect(gz.stdout).toMatch(/data import: spy_minute\.csv\.gz: done — 828 rows, 828 data points in 9 write\(s\)/);
    expect((gz.stdout.match(/→ equity\/usa\/minute\/spy\/20131008_trade\.zip/g) ?? []).length).toBe(9);
    // without --verbose only the summary line is printed
    const quiet = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv.gz'), '--ticker', 'SPY', '--resolution', 'Minute']);
    expect(quiet.code, quiet.out).toBe(0);
    expect(quiet.stdout).not.toMatch(/data import:/);
    expect(quiet.stdout).toMatch(/Successfully imported 828 data points of SPY from 828 row\(s\) of 1 file\(s\) into .* in [\d.]+ s/);
    expect(readLeanCsv(target)).toEqual(expected);

    const recs = JSON.parse(fs.readFileSync(path.join(datasets, 'spy_minute.json'), 'utf8')).candles;
    fs.writeFileSync(path.join(datasets, 'spy_minute.jsonl.gz'), zlib.gzipSync(recs.map((r) => JSON.stringify(r)).join('\n') + '\n'));
    const jsonl = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.jsonl.gz'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']);
    expect(jsonl.code, jsonl.out).toBe(0);
    expect(readLeanCsv(target)).toEqual(expected);

    // Excel: dates as date-styled serials (New York wall clock), a hidden first sheet, a second data sheet with other rows
    writeXlsx(path.join(datasets, 'spy_minute.xlsx'), [
      { name: 'Readme', rows: [['generated for the test']], hidden: true },
      { name: 'SPY', rows: [['Date', 'Open', 'High', 'Low', 'Close', 'Volume'], ...recs.map((r) => [new Date(r.time.replace(' ', 'T') + 'Z'), r.open, r.high, r.low, r.close, r.volume])] },
      { name: 'Other', rows: [['Date', 'Close'], [new Date(Date.UTC(2013, 9, 8, 9, 31)), 1]] },
    ]);
    const xlsx = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.xlsx'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']);
    expect(xlsx.code, xlsx.out).toBe(0);
    expect(xlsx.stdout).toMatch(/Successfully imported 828 data points/);
    expect(readLeanCsv(target)).toEqual(expected);
    const other = qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.xlsx'), '--ticker', 'SPY', '--resolution', 'Minute', '--sheet', 'Other', '--overwrite']);
    expect(other.code, other.out).toBe(0);
    expect(other.stdout).toMatch(/Successfully imported 1 data points/);
    expect(readLeanCsv(target).length).toBe(1);
    // restore the full file for later tests
    expect(qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite']).code).toBe(0);
  });

  test('a file of trades (time, price, size) at a bar resolution imports as bars of one price; quote ticks land in the quote file', () => {
    fs.writeFileSync(path.join(datasets, 'trades_minute.csv'), 'time,price,volume\n2013-10-08 09:31:00,167.5,100\n2013-10-08 09:32:00,167.6,200\n2013-10-08 09:33:00,167.4,50\n');
    const r = qc(['data', 'import', '--file', path.join(datasets, 'trades_minute.csv'), '--ticker', 'PXO', '--resolution', 'Minute']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully imported 3 data points of PXO/);
    expect(readLeanCsv(dataFile('equity', 'usa', 'minute', 'pxo', '20131008_trade.zip'))).toEqual(['34260000,1675000,1675000,1675000,1675000,100', '34320000,1676000,1676000,1676000,1676000,200', '34380000,1674000,1674000,1674000,1674000,50']);
    fs.writeFileSync(path.join(datasets, 'quotes_tick.csv'), 'time,bid,ask,bidsize,asksize\n2013-10-08 09:31:00.100,167.4,167.6,100,200\n2013-10-08 09:31:00.200,167.5,167.7,100,200\n');
    const q = qc(['data', 'import', '--file', path.join(datasets, 'quotes_tick.csv'), '--ticker', 'PXO', '--resolution', 'Tick']);
    expect(q.code, q.out).toBe(0);
    expect(q.stdout).toMatch(/Successfully imported 2 data points of PXO/);
    expect(fs.existsSync(dataFile('equity', 'usa', 'tick', 'pxo', '20131008_quote.zip')), q.out).toBe(true);
    expect(fs.existsSync(dataFile('equity', 'usa', 'tick', 'pxo', '20131008_trade.zip'))).toBe(false);
    // a corrupt time ends the import with the row named, instead of a bar on another day
    fs.writeFileSync(path.join(datasets, 'corrupt.csv'), 'time,open,high,low,close,volume\n2013-10-08 09:31:00,1,2,0.5,1.5,10\n2013-13-08 09:32:00,1,2,0.5,1.5,10\n');
    const c = qc(['data', 'import', '--file', path.join(datasets, 'corrupt.csv'), '--ticker', 'PXO', '--resolution', 'Minute']);
    expect(c.code, c.out).not.toBe(0);
    expect(c.stderr).toMatch(/row 2: .*not a valid date/);
  });

  test('round 112: --overwrite replaces what the job imports and nothing more: two daily files of one ticker, minute days across batches, an integer yyyyMMdd column', () => {
    // a directory of two yearly files of one ticker at daily resolution: the zip must hold both (the second file's first write
    // used to replace the file the first one had written)
    const yearly = path.join(datasets, 'yearly');
    fs.mkdirSync(yearly, { recursive: true });
    fs.writeFileSync(path.join(yearly, 'zzt-2012.csv'), 'Date,Open,High,Low,Close,Volume\n2012-12-28,10,11,9,10.5,100\n2012-12-31,10,11,9,10.6,200\n');
    fs.writeFileSync(path.join(yearly, 'zzt-2013.csv'), 'Date,Open,High,Low,Close,Volume\n2013-01-02,10,11,9,10.7,300\n');
    const r = qc(['data', 'import', '--file', yearly, '--ticker', 'ZZT', '--resolution', 'Daily', '--overwrite']);
    expect(r.code, r.out).toBe(0);
    expect(r.stdout).toMatch(/Successfully imported 3 data points of ZZT from 3 row\(s\) of 2 file\(s\)/);
    expect(readLeanCsv(dataFile('equity', 'usa', 'daily', 'zzt.zip'))).toEqual(['20121228 00:00,100000,110000,90000,105000,100', '20121231 00:00,100000,110000,90000,106000,200', '20130102 00:00,100000,110000,90000,107000,300']);

    // minute data of two days in one file, read in batches of 3 rows: both days' files hold the file's rows only. The
    // sample data has the full sessions of the 7th and the 11th; only the first batch's day used to be replaced, the other
    // merged into the 390 stale rows
    const days = ['20131007', '20131011'];
    const backup = Object.fromEntries(days.map((d) => [d, fs.readFileSync(dataFile('equity', 'usa', 'minute', 'spy', `${d}_trade.zip`))]));
    try {
      expect(readLeanCsv(dataFile('equity', 'usa', 'minute', 'spy', '20131011_trade.zip')).length).toBeGreaterThan(300);
      const rows = [];
      for (const day of ['2013-10-07', '2013-10-11']) for (let i = 0; i < 4; i++) rows.push(`${day} 09:${31 + i}:00,167.5,167.6,167.4,167.5,${100 + i}`);
      fs.writeFileSync(path.join(datasets, 'two_days.csv'), 'time,open,high,low,close,volume\n' + rows.join('\n') + '\n');
      const m = qc(['data', 'import', '--file', path.join(datasets, 'two_days.csv'), '--ticker', 'SPY', '--resolution', 'Minute', '--overwrite', '--batch-rows', '3']);
      expect(m.code, m.out).toBe(0);
      expect(m.stdout).toMatch(/Successfully imported 8 data points of SPY from 8 row\(s\)/);
      for (const day of days) expect(readLeanCsv(dataFile('equity', 'usa', 'minute', 'spy', `${day}_trade.zip`)), day).toEqual([0, 1, 2, 3].map((i) => `${34260000 + i * 60000},1675000,1676000,1674000,1675000,${100 + i}`));
    } finally {
      for (const d of days) fs.writeFileSync(dataFile('equity', 'usa', 'minute', 'spy', `${d}_trade.zip`), backup[d]);
    }

    // a JSON record whose date is the integer 20131008: a row of that day, not of 1970-08-22 (20131008 seconds after the epoch)
    fs.writeFileSync(path.join(datasets, 'intdate.json'), JSON.stringify([{ date: 20131008, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }, { date: 20131009, open: 1, high: 2, low: 0.5, close: 1.6, volume: 20 }]));
    const j = qc(['data', 'import', '--file', path.join(datasets, 'intdate.json'), '--ticker', 'ZZN', '--resolution', 'Daily']);
    expect(j.code, j.out).toBe(0);
    expect(readLeanCsv(dataFile('equity', 'usa', 'daily', 'zzn.zip'))).toEqual(['20131008 00:00,10000,20000,5000,15000,10', '20131009 00:00,10000,20000,5000,16000,20']);
  });

  test('errors: missing file, unknown format, bad --map, time zone, price scale, resolution, batch rows, sheet', () => {
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--batch-rows', '0']).stderr).toMatch(/--batch-rows/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'spy_minute.xlsx'), '--ticker', 'SPY', '--resolution', 'Minute', '--sheet', 'Nope']).stderr).toMatch(/no sheet 'Nope'/);
    expect(qc(['data', 'import', '--file', 'missing.csv', '--resolution', 'Daily']).stderr).toMatch(/Cannot find the file/);
    fs.writeFileSync(path.join(datasets, 'x.xls'), 'x');
    expect(qc(['data', 'import', '--file', path.join(datasets, 'x.xls'), '--resolution', 'Daily']).stderr).toMatch(/--format/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--map', 'close=Nope']).stderr).toMatch(/no column 'Nope'/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--timezone', 'Mars/Olympus']).stderr).toMatch(/not an IANA time zone/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Daily', '--price-scale', '-1']).stderr).toMatch(/--price-scale/);
    expect(qc(['data', 'import', '--file', path.join(datasets, 'multi.csv'), '--resolution', 'Weekly']).stderr).toMatch(/Invalid value for '--resolution'/);
  });
});
