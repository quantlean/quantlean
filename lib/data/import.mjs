/**
 * `qc-lean data import`: datasets in common formats (CSV with a header, JSON records, Parquet) → LEAN zip files in the
 * data folder. The file is parsed here (inside the engine worker, job 'import'); the rows become the same bar/tick
 * records a data provider's getHistory returns, and the engine (LeanDataWriter in wasm, DataTools.WriteData) writes
 * them like `qc-lean data download` does: price scaling, data time zone and file layout are LEAN's own.
 *
 * Column names are matched case-insensitively, ignoring spaces, underscores and dots (`Adj Close` → `adjclose`,
 * `bid.open` → `bidopen`); unknown columns are ignored. Times: ISO 8601 (with or without offset), `yyyyMMdd`,
 * `yyyyMMdd HH:mm[:ss]`, `yyyy-MM-dd HH:mm[:ss]`, Unix seconds/milliseconds/microseconds/nanoseconds, or a custom
 * `--time-format`. A value without an explicit offset is a wall clock of `--timezone` (default: the data time zone of
 * the symbol, the one LEAN files use; `exchange` is the exchange time zone, or any IANA name).
 */
import fs from 'node:fs';
import path from 'node:path';
import { packHistory, RESOLUTION_MS } from '../live/history.mjs';
import { zonedTimeToUtc } from '../live/zip.mjs';

export const IMPORT_FORMATS = ['csv', 'json', 'parquet'];
export const IMPORT_EXTENSIONS = { '.csv': 'csv', '.tsv': 'csv', '.txt': 'csv', '.json': 'json', '.jsonl': 'json', '.ndjson': 'json', '.parquet': 'parquet', '.pq': 'parquet' };

/** roles a column can play (the names of --map and --columns) */
export const ROLES = [
  'time', 'symbol',
  'open', 'high', 'low', 'close', 'volume',
  'bidOpen', 'bidHigh', 'bidLow', 'bidClose', 'bidSize', 'askOpen', 'askHigh', 'askLow', 'askClose', 'askSize',
  'price', 'quantity', 'bidPrice', 'askPrice', 'type', 'openInterest',
];

/** normalized header → role */
const ALIASES = {
  time: ['time', 'date', 'datetime', 'timestamp', 'ts', 't', 'opentime', 'dt', 'period', 'index', 'datetimeutc', 'timeutc', 'bartime', 'starttime', 'begin', 'start'],
  symbol: ['symbol', 'ticker', 'sym', 'instrument', 'security', 'code', 'pair', 'market'],
  open: ['open', 'o', 'openprice', 'px_open', 'pxopen', 'first'],
  high: ['high', 'h', 'highprice', 'pxhigh', 'max'],
  low: ['low', 'l', 'lowprice', 'pxlow', 'min'],
  close: ['close', 'c', 'closeprice', 'pxclose', 'px', 'value'],
  volume: ['volume', 'vol', 'v', 'basevolume', 'tradevolume', 'totalvolume'],
  bidOpen: ['bidopen', 'bido', 'openbid'],
  bidHigh: ['bidhigh', 'bidh', 'highbid'],
  bidLow: ['bidlow', 'bidl', 'lowbid'],
  bidClose: ['bidclose', 'bidc', 'closebid'],
  bidSize: ['bidsize', 'lastbidsize', 'bidvolume', 'bidqty', 'bidquantity', 'bidvol'],
  askOpen: ['askopen', 'asko', 'openask'],
  askHigh: ['askhigh', 'askh', 'highask'],
  askLow: ['asklow', 'askl', 'lowask'],
  askClose: ['askclose', 'askc', 'closeask'],
  askSize: ['asksize', 'lastasksize', 'askvolume', 'askqty', 'askquantity', 'askvol'],
  price: ['price', 'last', 'lastprice', 'trade', 'tradeprice', 'p'],
  quantity: ['quantity', 'size', 'qty', 'amount', 'tradesize', 'lastsize', 'q'],
  bidPrice: ['bid', 'bidprice', 'bestbid'],
  askPrice: ['ask', 'askprice', 'bestask', 'offer'],
  type: ['type', 'ticktype', 'kind'],
  openInterest: ['openinterest', 'oi'],
};

export function normalizeName(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** the format of a file: explicit (`--format`), else by extension */
export function detectFormat(file, explicit) {
  if (explicit && explicit !== 'auto') {
    const f = String(explicit).toLowerCase();
    if (!IMPORT_FORMATS.includes(f)) throw new Error(`Unknown format '${explicit}': expected one of ${IMPORT_FORMATS.join(', ')}`);
    return f;
  }
  const format = IMPORT_EXTENSIONS[path.extname(file).toLowerCase()];
  if (!format) throw new Error(`Cannot tell the format of '${path.basename(file)}' from its extension: pass --format ${IMPORT_FORMATS.join('|')}`);
  return format;
}

/** the files an import reads: the file itself, or every supported file of a directory (sorted) */
export function listImportFiles(target) {
  const st = fs.statSync(target, { throwIfNoEntry: false });
  if (!st) throw new Error(`Cannot find the file '${target}'`);
  if (st.isFile()) return [target];
  const files = fs.readdirSync(target).filter((n) => IMPORT_EXTENSIONS[path.extname(n).toLowerCase()]).sort().map((n) => path.join(target, n));
  if (!files.length) throw new Error(`'${target}' holds no ${Object.keys(IMPORT_EXTENSIONS).join('/')} file`);
  return files;
}

// ---- readers: file → { columns: string[], rows: any[][] } ------------------------------------------------------------

/** parses `--columns a,b,_,c` (positional names; `_` or an empty name skips the column) */
export function parseColumnList(spec) {
  if (!spec) return null;
  const names = String(spec).split(',').map((s) => s.trim());
  if (!names.some((n) => n && n !== '_')) throw new Error("Invalid value for '--columns': no column names given");
  return names;
}

/** parses `--map time=Date,close=Adj Close` → { role: columnName } */
export function parseColumnMap(spec) {
  const map = {};
  if (!spec) return map;
  for (const pair of String(spec).split(',')) {
    if (!pair.trim()) continue;
    const i = pair.indexOf('=');
    if (i < 0) throw new Error(`Invalid value for '--map': '${pair.trim()}' is not ROLE=COLUMN`);
    const role = pair.slice(0, i).trim();
    const column = pair.slice(i + 1).trim();
    const hit = ROLES.find((r) => r.toLowerCase() === role.toLowerCase());
    if (!hit) throw new Error(`Invalid value for '--map': unknown role '${role}' (expected one of ${ROLES.join(', ')})`);
    if (!column) throw new Error(`Invalid value for '--map': no column for '${role}'`);
    map[hit] = column;
  }
  return map;
}

/**
 * Reads a dataset file as a table.
 * @param {string} file
 * @param {{format?: string, columns?: string[]|null, delimiter?: string}} [options]
 * @returns {Promise<{columns: string[], rows: any[][], format: string}>}
 */
export async function readTable(file, { format, columns = null, delimiter } = {}) {
  const fmt = detectFormat(file, format);
  if (fmt === 'csv') return { format: fmt, ...readCsv(fs.readFileSync(file, 'utf8'), { columns, delimiter }) };
  if (fmt === 'json') return { format: fmt, ...readJson(fs.readFileSync(file, 'utf8'), { columns }) };
  return { format: fmt, ...(await readParquet(file)) };
}

/** CSV/TSV text → table; the delimiter is detected from the first line (`,` `;` `\t` `|`) unless given */
export function readCsv(text, { columns = null, delimiter } = {}) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = splitCsvLines(text);
  const first = lines.find((l) => l.trim() && !l.startsWith('#')) ?? '';
  const delim = delimiter ?? detectDelimiter(first);
  const rows = [];
  for (const line of lines) {
    if (!line.trim() || line.startsWith('#')) continue;
    rows.push(parseCsvLine(line, delim));
  }
  if (!rows.length) return { columns: columns ?? [], rows: [] };
  if (columns) return { columns: fillColumns(columns, rows[0].length), rows };
  // a header row has at least one cell that is not a number and not a date-like value in a column that is numeric below
  const head = rows[0];
  const looksLikeHeader = head.some((cell) => /[a-z]/i.test(cell) && !/^\d{4}-\d{2}-\d{2}/.test(cell) && Number.isNaN(Number(cell)) && Number.isNaN(Date.parse(cell)));
  if (!looksLikeHeader) throw new Error('The CSV file has no header row: pass --columns with the column roles in file order (e.g. --columns time,open,high,low,close,volume)');
  return { columns: head.map((c) => c.trim()), rows: rows.slice(1) };
}

function fillColumns(columns, width) {
  const out = columns.slice(0, Math.max(width, columns.length));
  while (out.length < width) out.push('_');
  return out;
}

function detectDelimiter(line) {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = -1;
  for (const d of candidates) {
    const count = parseCsvLine(line, d).length - 1;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best;
}

/** splits on newlines outside quotes */
function splitCsvLines(text) {
  const lines = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      lines.push(text.slice(start, i));
      if (ch === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
    }
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

export function parseCsvLine(line, delim) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { cells.push(cell); cell = ''; }
    else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

/**
 * JSON text → table. Shapes: an array of records; an array of arrays (needs `columns`); pandas `orient=split`
 * ({columns, data}); `orient=columns` ({col: {index: value}}); `orient=index` ({index: {col: value}}); an object wrapping
 * the records in its first array property (data, bars, rows, values, result, candles, klines, ...); NDJSON (one record a line).
 */
export function readJson(text, { columns = null } = {}) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    try {
      value = lines.map((l) => JSON.parse(l));
    } catch {
      throw new Error(`Invalid JSON: ${e.message}`);
    }
  }
  if (value && !Array.isArray(value) && typeof value === 'object') {
    if (Array.isArray(value.columns) && Array.isArray(value.data)) {
      // pandas orient=split (an index array holds the times when the columns have none)
      const cols = value.columns.map(String);
      const rows = value.data.map((r) => (Array.isArray(r) ? r : cols.map((c) => r?.[c])));
      if (Array.isArray(value.index) && !cols.some((c) => ALIASES.time.includes(normalizeName(c)))) {
        return { columns: ['index', ...cols], rows: rows.map((r, i) => [value.index[i], ...r]) };
      }
      return { columns: cols, rows };
    }
    const arrayProp = Object.entries(value).find(([, v]) => Array.isArray(v));
    if (arrayProp) value = arrayProp[1];
    else {
      const entries = Object.entries(value);
      if (entries.length && entries.every(([, v]) => v && typeof v === 'object' && !Array.isArray(v))) {
        const innerKeys = Object.keys(entries[0][1]);
        const innerLooksLikeRecord = innerKeys.some((k) => ROLES.some((r) => r !== 'time' && r !== 'symbol' && ALIASES[r].includes(normalizeName(k))));
        if (innerLooksLikeRecord) {
          // orient=index: {index: {col: value}}
          const cols = uniqueKeys(entries.map(([, v]) => v));
          const hasTime = cols.some((c) => ALIASES.time.includes(normalizeName(c)));
          return { columns: hasTime ? cols : ['index', ...cols], rows: entries.map(([k, v]) => (hasTime ? cols.map((c) => v[c]) : [k, ...cols.map((c) => v[c])])) };
        }
        // orient=columns: {col: {index: value}}
        const cols = entries.map(([k]) => k);
        const index = Object.keys(entries[0][1]);
        const hasTime = cols.some((c) => ALIASES.time.includes(normalizeName(c)));
        return { columns: hasTime ? cols : ['index', ...cols], rows: index.map((i) => (hasTime ? cols.map((c) => value[c][i]) : [i, ...cols.map((c) => value[c][i])])) };
      }
      throw new Error('Unsupported JSON shape: expected an array of records, an array of arrays (with --columns), or an object holding one');
    }
  }
  if (!Array.isArray(value)) throw new Error('Unsupported JSON shape: expected an array of records');
  if (!value.length) return { columns: columns ?? [], rows: [] };
  if (Array.isArray(value[0])) {
    if (!columns) throw new Error('The JSON file holds arrays without column names: pass --columns with the roles in order (e.g. --columns time,open,high,low,close,volume)');
    return { columns: fillColumns(columns, value[0].length), rows: value };
  }
  if (typeof value[0] !== 'object' || value[0] === null) throw new Error('Unsupported JSON shape: the array holds neither records nor arrays');
  const cols = columns ?? uniqueKeys(value);
  return { columns: cols, rows: value.map((r) => cols.map((c) => r?.[c])) };
}

function uniqueKeys(records) {
  const keys = [];
  const seen = new Set();
  for (const r of records) for (const k of Object.keys(r ?? {})) if (!seen.has(k)) { seen.add(k); keys.push(k); }
  return keys;
}

/** Parquet file → table (hyparquet, with the extra codecs of hyparquet-compressors) */
export async function readParquet(file) {
  const [{ parquetReadObjects, asyncBufferFromFile }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
  const buffer = await asyncBufferFromFile(file);
  const records = await parquetReadObjects({ file: buffer, compressors });
  if (!records.length) return { columns: [], rows: [] };
  const cols = uniqueKeys(records);
  return { columns: cols, rows: records.map((r) => cols.map((c) => r[c])) };
}

// ---- rows → bars/ticks -------------------------------------------------------------------------------------------------

/**
 * Resolves which column plays which role.
 * @param {string[]} columns
 * @param {{[role: string]: string}} [map]   explicit role → column name (exact, or normalized match)
 * @returns {{[role: string]: number}} role → column index
 */
export function resolveRoles(columns, map = {}) {
  const normalized = columns.map(normalizeName);
  const roles = {};
  const taken = new Set();
  for (const [role, column] of Object.entries(map)) {
    let i = columns.indexOf(column);
    if (i < 0) i = normalized.indexOf(normalizeName(column));
    if (i < 0) throw new Error(`--map ${role}=${column}: the file has no column '${column}' (columns: ${columns.join(', ')})`);
    roles[role] = i;
    taken.add(i);
  }
  for (const role of ROLES) {
    if (roles[role] !== undefined) continue;
    // exact role name first, then aliases in order
    const names = [normalizeName(role), ...ALIASES[role]];
    for (const name of names) {
      const i = normalized.findIndex((n, idx) => n === name && !taken.has(idx));
      if (i >= 0) { roles[role] = i; taken.add(i); break; }
    }
  }
  return roles;
}

/** the data kind the columns describe: trade bars (OHLC), quote bars (bid/ask sides) or ticks (price, bid/ask) */
export function inferKind(roles, { resolution, dataType } = {}) {
  const has = (r) => roles[r] !== undefined;
  const hasOhlc = has('close') || (has('open') && has('high') && has('low'));
  const hasQuoteBars = has('bidClose') || has('askClose') || has('bidOpen') || has('askOpen');
  const hasTicks = has('price') || has('bidPrice') || has('askPrice') || has('openInterest');
  if (resolution === 'Tick') {
    if (!hasTicks && !hasOhlc) throw new Error('Tick resolution needs a price (or bid/ask) column');
    return 'ticks';
  }
  if (dataType === 'Quote') {
    if (!hasQuoteBars && !hasTicks) throw new Error('Quote data needs bid/ask columns (bid_open … ask_close, or bid/ask)');
    return 'quoteBars';
  }
  if (dataType === 'OpenInterest') return 'ticks';
  if (dataType === 'Trade') {
    if (!hasOhlc && !hasTicks) throw new Error('Trade data needs open/high/low/close columns (or a price column)');
    return 'tradeBars';
  }
  if (hasOhlc) return 'tradeBars';
  if (hasQuoteBars) return 'quoteBars';
  if (hasTicks) return 'ticks';
  throw new Error('Cannot find price columns: expected open/high/low/close, bid/ask sides or price (use --map ROLE=COLUMN to name them)');
}

const TICK_TYPE_WORDS = { trade: 'trade', t: 'trade', 0: 'trade', quote: 'quote', q: 'quote', 1: 'quote', openinterest: 'openInterest', oi: 'openInterest', 2: 'openInterest' };

/**
 * Converts table rows into bar/tick records grouped by symbol.
 * @param {{columns: string[], rows: any[][]}} table
 * @param {object} o
 * @param {{[role: string]: number}} o.roles
 * @param {'tradeBars'|'quoteBars'|'ticks'} o.kind
 * @param {string} o.resolution
 * @param {string} [o.dataType]            Trade | Quote | OpenInterest (ticks of that type when the file has no type column)
 * @param {(local: number) => number} o.toUtc   wall clock (encoded as UTC ms) → UTC ms, for times without an offset
 * @param {string} [o.timeFormat]
 * @param {'start'|'end'} [o.barTime]      what the time column holds (default start)
 * @param {string} [o.ticker]              every row belongs to this symbol
 * @param {string} [o.defaultSymbol]       symbol when the file has no symbol column
 * @param {number} [o.priceScale]          multiply prices (e.g. 0.0001 for data already in LEAN deci-cents)
 * @returns {{groups: Map<string, object[]>, skipped: number}}
 */
export function convertRows(table, { roles, kind, resolution, dataType, toUtc, timeFormat, barTime = 'start', ticker, defaultSymbol, priceScale = 1 }) {
  if (roles.time === undefined) throw new Error(`Cannot find the time column (columns: ${table.columns.join(', ') || 'none'}); use --map time=COLUMN`);
  const periodMs = RESOLUTION_MS[resolution] ?? 60_000;
  const groups = new Map();
  let skipped = 0;
  const num = (row, role, fallback) => {
    const i = roles[role];
    if (i === undefined) return fallback;
    const v = row[i];
    if (v === null || v === undefined || v === '') return fallback;
    const n = typeof v === 'bigint' ? Number(v) : Number(v);
    if (Number.isNaN(n)) throw new Error(`'${v}' in column '${table.columns[i]}' is not a number`);
    return n * (PRICE_ROLES.has(role) ? priceScale : 1);
  };
  for (let r = 0; r < table.rows.length; r++) {
    const row = table.rows[r];
    const rawTime = row[roles.time];
    if (rawTime === null || rawTime === undefined || rawTime === '') { skipped++; continue; }
    let time;
    try {
      time = parseTime(rawTime, { toUtc, timeFormat });
    } catch (e) {
      throw new Error(`row ${r + 1}: ${e.message}`);
    }
    let record;
    try {
      if (kind === 'tradeBars') {
        const close = num(row, 'close', num(row, 'price', undefined));
        if (close === undefined) { skipped++; continue; }
        const open = num(row, 'open', close), high = num(row, 'high', Math.max(open, close)), low = num(row, 'low', Math.min(open, close));
        record = { time: barTime === 'end' ? time - periodMs : time, period: periodMs, open, high, low, close, volume: num(row, 'volume', num(row, 'quantity', 0)) };
      } else if (kind === 'quoteBars') {
        const bidClose = num(row, 'bidClose', num(row, 'bidPrice', undefined));
        const askClose = num(row, 'askClose', num(row, 'askPrice', undefined));
        if (bidClose === undefined && askClose === undefined) { skipped++; continue; }
        const side = (c, o, h, l) => (c === undefined ? undefined : { open: num(row, o, c), high: num(row, h, Math.max(num(row, o, c), c)), low: num(row, l, Math.min(num(row, o, c), c)), close: c });
        record = {
          time: barTime === 'end' ? time - periodMs : time, period: periodMs,
          bid: side(bidClose, 'bidOpen', 'bidHigh', 'bidLow'), lastBidSize: num(row, 'bidSize', 0),
          ask: side(askClose, 'askOpen', 'askHigh', 'askLow'), lastAskSize: num(row, 'askSize', 0),
        };
      } else {
        let type = dataType === 'Quote' ? 'quote' : dataType === 'OpenInterest' ? 'openInterest' : undefined;
        if (roles.type !== undefined) {
          const w = TICK_TYPE_WORDS[normalizeName(row[roles.type])];
          if (!w) throw new Error(`'${row[roles.type]}' in column '${table.columns[roles.type]}' is not a tick type (trade, quote, openInterest)`);
          type = w;
        }
        const price = num(row, 'price', num(row, 'close', undefined));
        const oi = num(row, 'openInterest', undefined);
        const bidPrice = num(row, 'bidPrice', num(row, 'bidClose', 0)), askPrice = num(row, 'askPrice', num(row, 'askClose', 0));
        if (!type) type = oi !== undefined && price === undefined ? 'openInterest' : price === undefined && (bidPrice || askPrice) ? 'quote' : 'trade';
        if (type === 'trade' && price === undefined) { skipped++; continue; }
        record = {
          time, type,
          price: type === 'openInterest' ? (oi ?? price ?? 0) : (price ?? 0),
          quantity: num(row, 'quantity', num(row, 'volume', 0)),
          bidPrice, bidSize: num(row, 'bidSize', 0), askPrice, askSize: num(row, 'askSize', 0),
        };
      }
    } catch (e) {
      throw new Error(`row ${r + 1}: ${e.message}`);
    }
    const symbol = ticker ?? (roles.symbol !== undefined && row[roles.symbol] != null && String(row[roles.symbol]).trim() ? String(row[roles.symbol]).trim() : defaultSymbol);
    if (!symbol) throw new Error('Cannot tell the ticker: pass --ticker, or add a symbol column (or name it with --map symbol=COLUMN)');
    let list = groups.get(symbol);
    if (!list) groups.set(symbol, (list = []));
    list.push(record);
  }
  return { groups, skipped };
}

const PRICE_ROLES = new Set(['open', 'high', 'low', 'close', 'bidOpen', 'bidHigh', 'bidLow', 'bidClose', 'askOpen', 'askHigh', 'askLow', 'askClose', 'price', 'bidPrice', 'askPrice']);

// ---- time parsing -------------------------------------------------------------------------------------------------------

/**
 * A time value → UTC ms. Numbers are Unix time (seconds, ms, µs or ns by magnitude); Date objects are instants; strings
 * with an explicit offset/Z are instants; other strings are wall clocks converted with `toUtc`.
 */
export function parseTime(value, { toUtc = (ms) => ms, timeFormat } = {}) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('invalid date');
    return value.getTime();
  }
  if (typeof value === 'bigint') return unixToMs(Number(value));
  if (typeof value === 'number') return unixToMs(value);
  const s = String(value).trim();
  if (!s) throw new Error('empty time');
  if (timeFormat) return toUtc(parseWithFormat(s, timeFormat));
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    if (/^\d{8}$/.test(s)) return toUtc(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
    if (/^\d{14}$/.test(s)) return toUtc(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
    return unixToMs(Number(s));
  }
  // yyyyMMdd HH:mm[:ss] (LEAN hour/daily files)
  let m = /^(\d{4})(\d{2})(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return toUtc(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)));
  // yyyy-MM-dd[ T]HH:mm[:ss[.fff]][Z|±hh[:mm]]  (also yyyy/MM/dd and yyyy.MM.dd)
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|z|UTC|[+-]\d{2}(?::?\d{2})?)?$/.exec(s);
  if (m) {
    const ms = m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0;
    const local = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), ms);
    if (!m[8]) return toUtc(local);
    if (/^(Z|z|UTC)$/.test(m[8])) return local;
    const sign = m[8][0] === '-' ? -1 : 1;
    const digits = m[8].slice(1).replace(':', '');
    const offset = sign * ((+digits.slice(0, 2)) * 60 + (+(digits.slice(2) || 0))) * 60_000;
    return local - offset;
  }
  // dd.MM.yyyy[ HH:mm[:ss]] and MM/dd/yyyy[ HH:mm[:ss]]
  m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const [day, month] = m[2] === '/' ? [+m[3], +m[1]] : [+m[1], +m[3]];
    return toUtc(Date.UTC(+m[4], month - 1, day, +(m[5] ?? 0), +(m[6] ?? 0), +(m[7] ?? 0)));
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    // Date.parse of an offset-less string uses the process time zone: re-read it as a wall clock instead
    const d = new Date(parsed);
    const hasOffset = /(Z|[+-]\d{2}:?\d{2}|GMT|UTC)\s*$/i.test(s);
    if (hasOffset) return parsed;
    return toUtc(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()));
  }
  throw new Error(`'${s}' is not a recognized time (ISO 8601, yyyyMMdd, yyyyMMdd HH:mm, Unix seconds/ms; or pass --time-format)`);
}

function unixToMs(n) {
  const a = Math.abs(n);
  if (a < 1e11) return Math.round(n * 1000);        // seconds (until year 5138)
  if (a < 1e14) return Math.round(n);               // milliseconds
  if (a < 1e17) return Math.round(n / 1000);        // microseconds
  return Math.round(n / 1_000_000);                 // nanoseconds
}

/** tokens: yyyy MM dd HH mm ss fff (or f/ff); any other character matches itself */
export function parseWithFormat(s, format) {
  const re = /yyyy|MM|dd|HH|mm|ss|fff|ff|f|./gs;
  let pattern = '^';
  const fields = [];
  for (const tok of format.match(re) ?? []) {
    if (tok === 'yyyy') { pattern += '(\\d{4})'; fields.push('y'); }
    else if (tok === 'MM') { pattern += '(\\d{1,2})'; fields.push('M'); }
    else if (tok === 'dd') { pattern += '(\\d{1,2})'; fields.push('d'); }
    else if (tok === 'HH') { pattern += '(\\d{1,2})'; fields.push('H'); }
    else if (tok === 'mm') { pattern += '(\\d{1,2})'; fields.push('m'); }
    else if (tok === 'ss') { pattern += '(\\d{1,2})'; fields.push('s'); }
    else if (tok[0] === 'f') { pattern += '(\\d{1,9})'; fields.push('f'); }
    else pattern += tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  pattern += '$';
  const m = new RegExp(pattern).exec(s);
  if (!m) throw new Error(`'${s}' does not match the time format '${format}'`);
  const v = { y: 1970, M: 1, d: 1, H: 0, m: 0, s: 0, f: 0 };
  fields.forEach((f, i) => { v[f] = f === 'f' ? Math.round(Number(`0.${m[i + 1]}`) * 1000) : Number(m[i + 1]); });
  return Date.UTC(v.y, v.M - 1, v.d, v.H, v.m, v.s, v.f);
}

// ---- the engine job -----------------------------------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {object} o.exports      engine exports (SymbolInfo, WriteData)
 * @param {object} o.config
 * @param {(level: string, message: string) => void} o.log
 * @param {object} o.import
 * @param {string[]} o.import.files
 * @param {string} [o.import.format]
 * @param {string[]|null} [o.import.columns]
 * @param {{[role: string]: string}} [o.import.map]
 * @param {string} o.import.securityType
 * @param {string} o.import.market
 * @param {string} o.import.resolution
 * @param {string} [o.import.dataType]      Trade | Quote | OpenInterest (default: inferred from the columns)
 * @param {string} [o.import.ticker]
 * @param {string} [o.import.timeZone]      IANA name | 'data' (default) | 'exchange' | 'UTC'
 * @param {string} [o.import.timeFormat]
 * @param {'start'|'end'} [o.import.barTime]
 * @param {number} [o.import.priceScale]
 * @param {string} [o.import.delimiter]
 * @param {boolean} [o.import.overwrite]
 */
export async function runImportJob({ exports, log, import: options }) {
  const { files, format, columns, map = {}, securityType, market, resolution, dataType, ticker, timeZone = 'data', timeFormat, barTime, priceScale, delimiter, overwrite } = options;
  const summary = { files: 0, points: 0, rows: 0, skipped: 0, symbols: [], written: [] };
  const infos = new Map();
  const symbolInfo = (value) => {
    let info = infos.get(value);
    if (!info) {
      info = JSON.parse(exports.SymbolInfo(JSON.stringify({ value, market, securityType })));
      infos.set(value, info);
    }
    return info;
  };
  for (const file of files) {
    const table = await readTable(file, { format, columns, delimiter });
    summary.files++;
    if (!table.rows.length) { log('Trace', `data import: ${path.basename(file)}: no rows`); continue; }
    const roles = resolveRoles(table.columns, map);
    const kind = inferKind(roles, { resolution, dataType });
    const tickType = dataType ?? (kind === 'quoteBars' ? 'Quote' : 'Trade');
    const defaultSymbol = path.basename(file, path.extname(file)).toUpperCase();
    // time zone: per symbol when it depends on the symbol (data/exchange), else fixed
    const zoneFor = (info) => (timeZone === 'data' ? info.dataTimeZone : timeZone === 'exchange' ? info.exchangeTimeZone : timeZone);
    const probe = ticker ?? (roles.symbol === undefined ? defaultSymbol : null);
    let toUtc;
    if (probe || !/^(data|exchange)$/.test(timeZone)) {
      const zone = probe ? zoneFor(symbolInfo(probe)) : timeZone;
      toUtc = /^(utc|z|gmt)$/i.test(zone) ? (ms) => ms : (ms) => zonedTimeToUtc(ms, zone);
    }
    let converted;
    if (toUtc) converted = convertRows(table, { roles, kind, resolution, dataType, toUtc, timeFormat, barTime, ticker, defaultSymbol, priceScale });
    else {
      // a multi-symbol file with symbol-dependent zones: convert per symbol
      const symbolIndex = roles.symbol;
      const bySymbol = new Map();
      for (const row of table.rows) {
        const s = row[symbolIndex] != null && String(row[symbolIndex]).trim() ? String(row[symbolIndex]).trim() : defaultSymbol;
        let list = bySymbol.get(s);
        if (!list) bySymbol.set(s, (list = []));
        list.push(row);
      }
      converted = { groups: new Map(), skipped: 0 };
      for (const [s, rows] of bySymbol) {
        const zone = zoneFor(symbolInfo(s));
        const c = convertRows({ columns: table.columns, rows }, { roles, kind, resolution, dataType, toUtc: /^(utc|z|gmt)$/i.test(zone) ? (ms) => ms : (ms) => zonedTimeToUtc(ms, zone), timeFormat, barTime, ticker: s, defaultSymbol, priceScale });
        for (const [k, v] of c.groups) converted.groups.set(k, v);
        converted.skipped += c.skipped;
      }
    }
    summary.rows += table.rows.length;
    summary.skipped += converted.skipped;
    for (const [value, records] of converted.groups) {
      const info = symbolInfo(value);
      const symbol = { value: info.value, id: info.id, market: info.market, securityType: info.securityType };
      if (!summary.symbols.includes(info.value)) summary.symbols.push(info.value);
      records.sort((a, b) => a.time - b.time);
      const unique = kind === 'ticks' ? records : dedupeByTime(records);
      if (unique.length !== records.length) log('Trace', `data import: ${info.value}: ${records.length - unique.length} duplicate time(s) dropped (the last row of a time wins)`);
      let total = 0;
      for (const chunk of monthChunks(unique, resolution)) {
        const packed = packHistory({ resolution, tickType, periodMs: RESOLUTION_MS[resolution], kind }, { kind, bars: chunk });
        if (!packed || !packed.values.length) continue;
        const written = JSON.parse(exports.WriteData(JSON.stringify({ symbol, resolution, tickType, kind, exchangeTime: false, writePolicy: overwrite ? 'Overwrite' : 'Merge' }), Float64Array.from(packed.values)));
        total += written.count;
        if (written.path && !summary.written.includes(written.path)) summary.written.push(written.path);
        log('Trace', `data import: ${path.basename(file)} → ${info.value} ${tickType} ${resolution} ${written.first}..${written.last}: ${written.count} data points${written.path ? ` → ${written.path}` : ''}`);
      }
      summary.points += total;
    }
    if (converted.skipped) log('Trace', `data import: ${path.basename(file)}: ${converted.skipped} row(s) without time or price skipped`);
  }
  return summary;
}

/** sorted bars with the same time collapse into the last one (a stable sort keeps file order within a time) */
export function dedupeByTime(records) {
  const out = [];
  for (const r of records) {
    if (out.length && out[out.length - 1].time === r.time) out[out.length - 1] = r;
    else out.push(r);
  }
  return out;
}

/** splits sorted records into calendar-month batches for intraday resolutions (memory bound of one WriteData call) */
export function monthChunks(records, resolution) {
  if (resolution === 'Hour' || resolution === 'Daily' || records.length <= 50_000) return [records];
  const out = [];
  let current = [];
  let key = null;
  for (const r of records) {
    const d = new Date(r.time);
    const k = d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (key !== null && k !== key) { out.push(current); current = []; }
    key = k;
    current.push(r);
  }
  if (current.length) out.push(current);
  return out;
}
