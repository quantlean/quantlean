/**
 * `quantlean data import`: datasets in common formats (CSV with a header, JSON/JSONL records, Parquet, Excel, any of the
 * text ones gzipped) → LEAN zip files in the data folder. The file is parsed here (inside the engine worker, job
 * 'import') as a stream of row batches (`readBatches`, an async iterator: CSV/JSONL lines, JSON array elements, Parquet
 * row groups, Excel rows); the rows become the same bar/tick records a data provider's getHistory returns, and the
 * engine (LeanDataWriter in wasm, DataTools.WriteData) writes them like `quantlean data download` does: price scaling,
 * data time zone and file layout are LEAN's own. Memory stays bounded by the batch size, not the file size.
 *
 * Column names are matched case-insensitively, ignoring spaces, underscores and dots (`Adj Close` → `adjclose`,
 * `bid.open` → `bidopen`); unknown columns are ignored. Times: ISO 8601 (with or without offset), `yyyyMMdd`,
 * `yyyyMMdd HH:mm[:ss]`, `yyyy-MM-dd HH:mm[:ss]`, Unix seconds/milliseconds/microseconds/nanoseconds, or a custom
 * `--time-format`. A value without an explicit offset is a wall clock of `--timezone` (default: the data time zone of
 * the symbol, the one LEAN files use; `exchange` is the exchange time zone, or any IANA name).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { packHistory, RESOLUTION_MS } from '../live/history.mjs';
import { zonedTimeToUtc, tzOffsetMs } from '../live/zip.mjs';
import { WallClock, readXlsxRows } from './xlsx.mjs';

export const IMPORT_FORMATS = ['csv', 'json', 'jsonl', 'parquet', 'xlsx'];
export const IMPORT_EXTENSIONS = { '.csv': 'csv', '.tsv': 'csv', '.txt': 'csv', '.json': 'json', '.jsonl': 'jsonl', '.ndjson': 'jsonl', '.parquet': 'parquet', '.pq': 'parquet', '.xlsx': 'xlsx', '.xlsm': 'xlsx' };
/** compressed text files: the inner extension decides the format */
export const COMPRESSED_EXTENSIONS = { '.gz': 'gzip', '.gzip': 'gzip' };
/** rows per batch of the stream readers (and the flush threshold of the writer) */
export const DEFAULT_BATCH_ROWS = 50_000;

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

/** compression of a file by its last extension: 'gzip' | null */
export function detectCompression(file) {
  return COMPRESSED_EXTENSIONS[path.extname(file).toLowerCase()] ?? null;
}

/** the format of a file: explicit (`--format`), else by extension (the one before .gz for compressed files) */
export function detectFormat(file, explicit) {
  if (explicit && explicit !== 'auto') {
    const f = String(explicit).toLowerCase();
    if (!IMPORT_FORMATS.includes(f)) throw new Error(`Unknown format '${explicit}': expected one of ${IMPORT_FORMATS.join(', ')}`);
    return f;
  }
  const inner = detectCompression(file) ? file.slice(0, -path.extname(file).length) : file;
  const format = IMPORT_EXTENSIONS[path.extname(inner).toLowerCase()];
  if (!format) throw new Error(`Cannot tell the format of '${path.basename(file)}' from its extension: pass --format ${IMPORT_FORMATS.join('|')}`);
  if (detectCompression(file) && (format === 'parquet' || format === 'xlsx')) throw new Error(`'${path.basename(file)}': gzip is supported for text files (csv, json, jsonl), not for ${format}`);
  return format;
}

function isImportFile(name) {
  const inner = detectCompression(name) ? name.slice(0, -path.extname(name).length) : name;
  const format = IMPORT_EXTENSIONS[path.extname(inner).toLowerCase()];
  return !!format && !(detectCompression(name) && (format === 'parquet' || format === 'xlsx'));
}

/** the files an import reads: the file itself, or every supported file of a directory (sorted) */
export function listImportFiles(target) {
  const st = fs.statSync(target, { throwIfNoEntry: false });
  if (!st) throw new Error(`Cannot find the file '${target}'`);
  if (st.isFile()) return [target];
  const files = fs.readdirSync(target).filter(isImportFile).sort().map((n) => path.join(target, n));
  if (!files.length) throw new Error(`'${target}' holds no ${Object.keys(IMPORT_EXTENSIONS).join('/')} file (optionally .gz)`);
  return files;
}

/** a readable byte stream of the file, decompressed when its extension says so */
export function openFileStream(file) {
  const raw = fs.createReadStream(file);
  return detectCompression(file) === 'gzip' ? raw.pipe(zlib.createGunzip()) : raw;
}

/** utf-8 text chunks of a (possibly compressed) file, BOM removed */
export async function* textChunks(file) {
  const decoder = new TextDecoder('utf-8');
  let first = true;
  for await (const chunk of openFileStream(file)) {
    let text = decoder.decode(chunk, { stream: true });
    if (first) { if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); first = false; }
    if (text) yield text;
  }
  const rest = decoder.decode();
  if (rest) yield rest;
}

/** lines of a (possibly compressed) text file, streamed; newlines inside double quotes do not end a line when `quotes` */
export async function* textLines(file, { quotes = false } = {}) {
  let buf = '';
  let quoted = false;
  let scanned = 0; // chars of buf already scanned (the quote state covers them)
  for await (const text of textChunks(file)) {
    buf += text;
    let start = 0;
    for (let i = scanned; i < buf.length; i++) {
      const ch = buf[i];
      if (quotes && ch === '"') quoted = !quoted;
      else if (!quoted && (ch === '\n' || ch === '\r')) {
        yield buf.slice(start, i);
        if (ch === '\r' && buf[i + 1] === '\n') i++;
        start = i + 1;
      }
    }
    scanned = buf.length - start;
    buf = buf.slice(start);
  }
  if (buf.length) yield buf;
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
 * Reads a dataset file as a stream of row batches: `{columns, rows}` objects, every batch with the same columns.
 * CSV/JSONL are read line by line, a JSON array element by element, Parquet by row groups, Excel row by row; text files
 * may be gzipped (.csv.gz, .jsonl.gz, ...). A whole-file fallback covers JSON shapes that cannot stream (wrapper objects,
 * pandas orient=split/columns/index).
 * @param {string} file
 * @param {{format?: string, columns?: string[]|null, delimiter?: string, sheet?: string, batchRows?: number}} [options]
 * @returns {AsyncGenerator<{columns: string[], rows: any[][]}>}
 */
export async function* readBatches(file, { format, columns = null, delimiter, sheet, batchRows = DEFAULT_BATCH_ROWS } = {}) {
  const fmt = detectFormat(file, format);
  if (fmt === 'csv') yield* csvBatches(file, { columns, delimiter, batchRows });
  else if (fmt === 'jsonl') yield* jsonlBatches(file, { columns, batchRows });
  else if (fmt === 'json') yield* jsonBatches(file, { columns, batchRows });
  else if (fmt === 'parquet') yield* parquetBatches(file, { batchRows });
  else yield* xlsxBatches(file, { columns, sheet, batchRows });
}

/**
 * Reads a dataset file whole as a table (the batches of readBatches concatenated).
 * @returns {Promise<{columns: string[], rows: any[][], format: string}>}
 */
export async function readTable(file, options = {}) {
  const fmt = detectFormat(file, options.format);
  let columns = options.columns ?? [];
  const rows = [];
  for await (const batch of readBatches(file, options)) {
    columns = batch.columns;
    for (const r of batch.rows) rows.push(r);
  }
  return { format: fmt, columns, rows };
}

async function* csvBatches(file, { columns, delimiter, batchRows }) {
  let header = columns ? fillColumns(columns, 0) : null;
  let delim = delimiter;
  let rows = [];
  for await (const line of textLines(file, { quotes: true })) {
    if (!line.trim() || line.startsWith('#')) continue;
    delim ??= detectDelimiter(line);
    const cells = parseCsvLine(line, delim);
    if (!header) {
      if (!looksLikeHeader(cells)) throw new Error('The CSV file has no header row: pass --columns with the column roles in file order (e.g. --columns time,open,high,low,close,volume)');
      header = cells.map((c) => c.trim());
      continue;
    }
    if (columns && cells.length > header.length) header = fillColumns(columns, cells.length);
    rows.push(cells);
    if (rows.length >= batchRows) { yield { columns: header, rows }; rows = []; }
  }
  if (rows.length || header) yield { columns: header ?? [], rows };
}

function looksLikeHeader(cells) {
  return cells.some((cell) => /[a-z]/i.test(cell) && !/^\d{4}-\d{2}-\d{2}/.test(cell) && Number.isNaN(Number(cell)) && Number.isNaN(Date.parse(cell)));
}

async function* jsonlBatches(file, { columns, batchRows }) {
  let header = columns ? fillColumns(columns, 0) : null;
  let rows = [];
  let n = 0;
  for await (const line of textLines(file)) {
    if (!line.trim()) continue;
    n++;
    let value;
    try { value = JSON.parse(line); } catch (e) { throw new Error(`Invalid JSON on line ${n}: ${e.message}`); }
    if (Array.isArray(value)) {
      if (!columns) throw new Error('The JSONL file holds arrays without column names: pass --columns with the roles in order');
      if (value.length > header.length) header = fillColumns(columns, value.length);
      rows.push(value);
    } else if (value && typeof value === 'object') {
      if (!header) header = [];
      for (const k of Object.keys(value)) if (!header.includes(k)) header = [...header, k];
      rows.push(header.map((c) => value[c]));
    } else throw new Error(`line ${n} is neither a record nor an array`);
    if (rows.length >= batchRows) { yield { columns: header, rows: alignRows(rows, header.length) }; rows = []; }
  }
  if (rows.length || header) yield { columns: header ?? [], rows: alignRows(rows, header?.length ?? 0) };
}

/** rows read before a new key appeared get the missing trailing cells */
function alignRows(rows, width) {
  for (const r of rows) while (r.length < width) r.push(undefined);
  return rows;
}

/**
 * A JSON file: a top-level array streams element by element (records, or arrays with `columns`); a top-level object that
 * is NDJSON streams line by line; any other object (wrapper, pandas orient=split/columns/index) is read whole.
 */
async function* jsonBatches(file, { columns, batchRows }) {
  const head = await peekText(file, 65_536);
  const firstChar = head.trimStart()[0];
  if (firstChar === '[') {
    yield* jsonArrayBatches(file, { columns, batchRows });
    return;
  }
  if (firstChar === '{') {
    const firstLine = head.slice(0, head.indexOf('\n') < 0 ? head.length : head.indexOf('\n')).trim();
    let ndjson = false;
    try { JSON.parse(firstLine); ndjson = /\S/.test(head.slice(firstLine.length + 1)); } catch { ndjson = false; }
    if (ndjson) { yield* jsonlBatches(file, { columns, batchRows }); return; }
  }
  const text = await readAllText(file);
  const table = readJson(text, { columns });
  if (!table.rows.length) { yield table; return; }
  for (let i = 0; i < table.rows.length; i += batchRows) yield { columns: table.columns, rows: table.rows.slice(i, i + batchRows) };
}

async function peekText(file, bytes) {
  let out = '';
  for await (const text of textChunks(file)) {
    out += text;
    if (out.length >= bytes) break;
  }
  return out;
}

async function readAllText(file) {
  let out = '';
  for await (const text of textChunks(file)) out += text;
  return out;
}

/** streams the elements of a top-level JSON array: objects or arrays, found by bracket depth outside strings */
async function* jsonArrayBatches(file, { columns, batchRows }) {
  let header = columns ? fillColumns(columns, 0) : null;
  let rows = [];
  let buf = '';
  let depth = 0;          // 0 before the array, 1 inside it, 2+ inside an element
  let inString = false;
  let escaped = false;
  let elementStart = -1;
  let closed = false;
  let count = 0;
  const push = (text) => {
    count++;
    let value;
    try { value = JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON in array element ${count}: ${e.message}`); }
    if (Array.isArray(value)) {
      if (!columns) throw new Error('The JSON file holds arrays without column names: pass --columns with the roles in order (e.g. --columns time,open,high,low,close,volume)');
      if (value.length > header.length) header = fillColumns(columns, value.length);
      rows.push(value);
    } else if (value && typeof value === 'object') {
      if (!header) header = [];
      for (const k of Object.keys(value)) if (!header.includes(k)) header = [...header, k];
      rows.push(header.map((c) => value[c]));
    } else throw new Error(`Unsupported JSON shape: array element ${count} is neither a record nor an array`);
  };
  for await (const text of textChunks(file)) {
    buf += text;
    // scan the new part only (an unfinished element start lies in the retained prefix)
    let i = buf.length - text.length;
    for (; i < buf.length; i++) {
      const ch = buf[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; if (depth === 1 && elementStart < 0) throw new Error('Unsupported JSON shape: the array holds strings, expected records or arrays'); continue; }
      if (ch === '{' || ch === '[') {
        if (depth === 1 && elementStart < 0) elementStart = i;
        depth++;
      } else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 1 && elementStart >= 0) {
          push(buf.slice(elementStart, i + 1));
          elementStart = -1;
          if (rows.length >= batchRows) { yield { columns: header, rows: alignRows(rows, header.length) }; rows = []; }
        } else if (depth === 0) {
          // the array closed; whatever follows is ignored
          closed = true;
          buf = '';
          break;
        }
      } else if (depth === 1 && !/[\s,]/.test(ch)) throw new Error('Unsupported JSON shape: the array holds primitives, expected records or arrays');
    }
    if (closed) break;
    if (buf.length) {
      // keep only the unfinished element
      if (elementStart >= 0) { buf = buf.slice(elementStart); elementStart = 0; }
      else buf = '';
    }
  }
  if (!closed) throw new Error('Invalid JSON: the array is not closed');
  if (rows.length || header) yield { columns: header ?? [], rows: alignRows(rows, header?.length ?? 0) };
}

/** Parquet → row groups (hyparquet, with the extra codecs of hyparquet-compressors) */
async function* parquetBatches(file, { batchRows }) {
  const [{ parquetReadObjects, parquetMetadataAsync, asyncBufferFromFile }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
  const buffer = await asyncBufferFromFile(file);
  const metadata = await parquetMetadataAsync(buffer);
  const total = Number(metadata.num_rows ?? 0);
  if (!total) { yield { columns: [], rows: [] }; return; }
  let columns = null;
  let rowStart = 0;
  const groups = metadata.row_groups ?? [];
  const bounds = [];
  for (const g of groups) { const n = Number(g.num_rows); bounds.push([rowStart, rowStart + n]); rowStart += n; }
  for (const [start, end] of bounds) {
    for (let s = start; s < end; s += batchRows) {
      const records = await parquetReadObjects({ file: buffer, metadata, compressors, rowStart: s, rowEnd: Math.min(end, s + batchRows) });
      if (!records.length) continue;
      columns ??= uniqueKeys(records);
      yield { columns, rows: records.map((r) => columns.map((c) => r[c])) };
    }
  }
  if (!columns) yield { columns: [], rows: [] };
}

/** Excel → rows of the chosen sheet (own reader, lib/data/xlsx.mjs); the first non-empty row is the header unless `columns` */
async function* xlsxBatches(file, { columns, sheet, batchRows }) {
  let header = columns ? fillColumns(columns, 0) : null;
  let rows = [];
  for await (const cells of readXlsxRows(file, { sheet })) {
    if (!cells.some((c) => c !== null && c !== undefined && c !== '')) continue;
    if (!header) { header = cells.map((c) => (c === null || c === undefined ? '' : String(c).trim())); continue; }
    if (cells.length > header.length) header = columns ? fillColumns(columns, cells.length) : fillColumns(header, cells.length);
    rows.push(cells);
    if (rows.length >= batchRows) { yield { columns: header, rows }; rows = []; }
  }
  if (rows.length || header) yield { columns: header ?? [], rows };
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
  if (!looksLikeHeader(head)) throw new Error('The CSV file has no header row: pass --columns with the column roles in file order (e.g. --columns time,open,high,low,close,volume)');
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
  if (!hasTicks) throw new Error('Cannot find price columns: expected open/high/low/close, bid/ask sides or price (use --map ROLE=COLUMN to name them)');
  // a price (or bid/ask) column without bars: ticks at Tick resolution; at a bar resolution every row is a bar of one price,
  // since LEAN's writer has no tick layout for Second..Daily files (a Tick handed to it at Minute resolution fails inside the
  // engine with "LeanData.GenerateLine has not yet been implemented"); open interest alone is written as such at every resolution
  if (has('price')) return 'tradeBars';
  if (has('bidPrice') || has('askPrice')) return 'quoteBars';
  return 'ticks';
}

/**
 * The tick type of the LEAN file: `--data-type` when given, else what the columns describe (quote bars and bid/ask ticks are
 * Quote, open interest alone is OpenInterest, the rest Trade). Quote ticks used to be written into the `_trade.zip` file
 * when --data-type was not given, since the file took the Trade type whatever the ticks were.
 * @param {{[role: string]: number}} roles
 * @param {'tradeBars'|'quoteBars'|'ticks'} kind
 * @param {string} [dataType]
 */
export function inferTickType(roles, kind, dataType) {
  if (dataType) return dataType;
  if (kind === 'quoteBars') return 'Quote';
  if (kind === 'tradeBars') return 'Trade';
  const has = (r) => roles[r] !== undefined;
  if (has('price') || has('close') || has('type')) return 'Trade';
  if (has('bidPrice') || has('askPrice') || has('bidClose') || has('askClose')) return 'Quote';
  if (has('openInterest')) return 'OpenInterest';
  return 'Trade';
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
 * @param {number} [o.rowOffset]           rows before this table in the file (for row numbers in errors)
 * @returns {{groups: Map<string, object[]>, skipped: number}}
 */
export function convertRows(table, { roles, kind, resolution, dataType, toUtc, timeFormat, barTime = 'start', ticker, defaultSymbol, priceScale = 1, rowOffset = 0 }) {
  if (roles.time === undefined) throw new Error(`Cannot find the time column (columns: ${table.columns.join(', ') || 'none'}); use --map time=COLUMN`);
  const periodMs = RESOLUTION_MS[resolution] ?? 60_000;
  const groups = new Map();
  let skipped = 0;
  // how many times were a wall clock read through --timezone (the others carried an offset, or were Unix time or a Date:
  // instants, which no zone can shift): the plausibility check of the zone only speaks for the wall clock ones
  const wallClock = new Map();
  let wallClockRow = false;
  const countedToUtc = (ms) => { wallClockRow = true; return toUtc(ms); };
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
      wallClockRow = false;
      time = parseTime(rawTime, { toUtc: countedToUtc, timeFormat });
    } catch (e) {
      throw new Error(`row ${rowOffset + r + 1}: ${e.message}`);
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
      throw new Error(`row ${rowOffset + r + 1}: ${e.message}`);
    }
    const symbol = ticker ?? (roles.symbol !== undefined && row[roles.symbol] != null && String(row[roles.symbol]).trim() ? String(row[roles.symbol]).trim() : defaultSymbol);
    if (!symbol) throw new Error('Cannot tell the ticker: pass --ticker, or add a symbol column (or name it with --map symbol=COLUMN)');
    let list = groups.get(symbol);
    if (!list) groups.set(symbol, (list = []));
    list.push(record);
    if (wallClockRow) wallClock.set(symbol, (wallClock.get(symbol) ?? 0) + 1);
  }
  return { groups, skipped, wallClock };
}


const PRICE_ROLES = new Set(['open', 'high', 'low', 'close', 'bidOpen', 'bidHigh', 'bidLow', 'bidClose', 'askOpen', 'askHigh', 'askLow', 'askClose', 'price', 'bidPrice', 'askPrice']);

// ---- the plausibility of the time zone -------------------------------------------------------------------------------------

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** records of a symbol the check looks at (the first ones of the job): enough for a share, cheap enough for a zone lookup each */
export const PLAUSIBILITY_SAMPLE = 2000;
/** the check speaks from this many wall clock bars */
export const PLAUSIBILITY_MIN_RECORDS = 20;
/** a reading is off when less than this share of the volume sits in the regular session (SPY's own minute files: 88%) */
export const PLAUSIBILITY_OFF = 0.6;
/** a candidate reading is offered when at least this share of the volume sits in the regular session under it */
export const PLAUSIBILITY_FIT = 0.75;

/**
 * Where the instant falls in the exchange's week: 'market' (the regular session), 'extended' (pre- or post-market) or null
 * (closed), from the `marketHours` of SymbolInfo ({Monday: [{start, end, state}], ...}, minutes of the exchange's day)
 */
export function sessionAt(utcMs, exchangeTimeZone, marketHours) {
  const local = utcMs + tzOffsetMs(utcMs, exchangeTimeZone);
  const day = new Date(local).getUTCDay();
  const minute = ((local % DAY_MS) + DAY_MS) % DAY_MS / 60_000;
  let state = null;
  for (const s of marketHours[DAY_NAMES[day]] ?? []) {
    if (minute < s.start || minute >= s.end) continue;
    if (s.state === 'market') return 'market';
    state = 'extended';
  }
  return state;
}

/** the weight of a record in the session check: what traded in it, or 1 when the file carries no sizes */
const recordWeight = (r) => {
  const w = r.volume ?? r.quantity ?? ((r.bidSize ?? 0) + (r.askSize ?? 0));
  return Number.isFinite(w) && w > 0 ? w : 0;
};

/**
 * How much of what traded sits in the regular session when the bars' wall clock is read in `zone`, and the same for each
 * candidate zone. The regular session carries nearly all of a day's volume (88% of SPY's, with its pre- and post-market bars
 * in the file), so the share does not depend on whether the file has extended hours bars, where a count of bars would (the
 * market hours database gives US equities a trading day of 23 hours). `records` carry `time` as UTC ms obtained by reading
 * the wall clock in `zone`; for a candidate the wall clock is taken back and read again. Over at most `limit` records.
 * @param {{time: number, volume?: number, quantity?: number, bidSize?: number, askSize?: number}[]} records
 * @param {{exchangeTimeZone: string, marketHours: object}} info
 * @returns {{ total: number, weighted: boolean, weight: number, inside: number, candidates: {zone: string, inside: number}[] }}
 *   `weight` is the volume of the sample (its count when the file has no sizes), `inside` the part of it in the session
 */
export function zonePlausibility(records, info, zone, candidates = [], limit = PLAUSIBILITY_SAMPLE) {
  const sample = records.length > limit ? records.slice(0, limit) : records;
  const weights = sample.map(recordWeight);
  const weighted = weights.some((w) => w > 0);
  const used = { total: sample.length, weighted, weight: 0, inside: 0, candidates: [...new Set(candidates.filter((z) => z && z !== zone))].map((z) => ({ zone: z, inside: 0 })) };
  const inSession = (utc) => sessionAt(utc, info.exchangeTimeZone, info.marketHours) === 'market';
  const utcZone = isUtcZone(zone);
  sample.forEach((r, i) => {
    const w = weighted ? weights[i] : 1;
    used.weight += w;
    if (!w) return;
    if (inSession(r.time)) used.inside += w;
    if (!used.candidates.length) return;
    const wall = utcZone ? r.time : r.time + tzOffsetMs(r.time, zone);
    for (const o of used.candidates) if (inSession(isUtcZone(o.zone) ? wall : zonedTimeToUtc(wall, o.zone))) o.inside += w;
  });
  return used;
}

/**
 * The warning of `data import` for a symbol whose wall clock bars do not sit in the exchange's regular session the way a file
 * in the right zone does: when less than PLAUSIBILITY_OFF of the volume falls into the session under the zone used, or when a
 * candidate zone puts nearly all of it there and the zone used clearly less (a UTC export read as New York: 38%). Names the
 * candidate that fits best when one does (`pass --timezone Europe/Moscow`), else says that the times themselves are to be
 * checked. Null when the check has nothing to say: an always open market, an hour or daily file, too few wall clock bars, a
 * file whose volume sits in the session.
 */
export function zoneWarning({ symbol, resolution, zone, wallClock, total, plausibility, alwaysOpen }) {
  if (alwaysOpen || !plausibility || resolution === 'Hour' || resolution === 'Daily') return null;
  const n = plausibility.total;
  if (n < PLAUSIBILITY_MIN_RECORDS || wallClock < total / 2 || !plausibility.weight) return null;
  const share = (k) => k / plausibility.weight;
  const best = [...plausibility.candidates].sort((a, b) => b.inside - a.inside)[0];
  const used = share(plausibility.inside);
  const beaten = best && share(best.inside) >= 0.9 && share(best.inside) - used >= 0.3;
  if (used >= PLAUSIBILITY_OFF && !beaten) return null;
  const pct = (k) => `${Math.round(share(k) * 100)}%`;
  const what = plausibility.weighted ? `of the ${symbol} volume in the ${n} ${resolution.toLowerCase()} bars checked falls` : `of the ${n} ${symbol} ${resolution.toLowerCase()} bars checked fall`;
  let text = `${pct(plausibility.inside)} ${what} inside the regular trading hours of the exchange when their times are read as a wall clock of ${zone}`;
  if (best && share(best.inside) >= PLAUSIBILITY_FIT) text += `; read as ${best.zone}, ${pct(best.inside)} ${plausibility.weighted ? 'does' : 'do'}: if the file is in that zone, pass --timezone ${best.zone}`;
  else text += `; no other likely zone (${plausibility.candidates.map((c) => `${c.zone} ${pct(c.inside)}`).join(', ') || 'none tried'}) places it there either: check the times of the file`;
  text += '. A backtest drops the bars outside the regular session unless the subscription asks for extended market hours';
  return text;
}

// ---- time parsing -------------------------------------------------------------------------------------------------------

/**
 * A time value → UTC ms. Numbers are Unix time (seconds, ms, µs or ns by magnitude); Date objects are instants; strings
 * with an explicit offset/Z are instants; other strings are wall clocks converted with `toUtc`.
 */
export function parseTime(value, { toUtc = (ms) => ms, timeFormat } = {}) {
  if (value instanceof WallClock) return toUtc(value.localMs);
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('invalid date');
    return value.getTime();
  }
  if (typeof value === 'bigint') value = Number(value);
  if (typeof value === 'number') {
    // a date written as the integer yyyyMMdd or yyyyMMddHHmmss (an int column of a Parquet or JSON file, a plain number cell
    // of a workbook) is the same wall clock as the string "20131008" is below, not a Unix time of August 1970: read the same way
    const calendar = calendarNumber(value, toUtc);
    if (calendar !== null) return calendar;
    return unixToMs(value);
  }
  const s = String(value).trim();
  if (!s) throw new Error('empty time');
  if (timeFormat) return toUtc(parseWithFormat(s, timeFormat));
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    if (/^\d{8}$/.test(s)) return toUtc(calendarUtc(s, +s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8)));
    if (/^\d{14}$/.test(s)) return toUtc(calendarUtc(s, +s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
    return unixToMs(Number(s));
  }
  // yyyyMMdd HH:mm[:ss] (LEAN hour/daily files)
  let m = /^(\d{4})(\d{2})(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) return toUtc(calendarUtc(s, +m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)));
  // yyyy-MM-dd[ T]HH:mm[:ss[.fff]][Z|±hh[:mm]]  (also yyyy/MM/dd and yyyy.MM.dd)
  m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|z|UTC|[+-]\d{2}(?::?\d{2})?)?$/.exec(s);
  if (m) {
    const ms = m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0;
    const local = calendarUtc(s, +m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), ms);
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
    return toUtc(calendarUtc(s, +m[4], month, day, +(m[5] ?? 0), +(m[6] ?? 0), +(m[7] ?? 0)));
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

/**
 * Date.UTC of calendar fields that must exist: Date.UTC itself rolls an impossible value over (month 13 is January of the next
 * year, 25:61 the next morning), so a corrupt row used to become a bar of another day in silence; here it is the row's error.
 * `text` is the value as written, for the message. Seconds up to 60 are not accepted (LEAN data has no leap seconds).
 */
function calendarUtc(text, year, month, day, hour = 0, minute = 0, second = 0, ms = 0) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate(); // day 0 of the next month
  const bad = month < 1 || month > 12 ? `month ${month}`
    : day < 1 || day > daysInMonth ? `day ${day}`
    : hour > 23 ? `hour ${hour}`
    : minute > 59 ? `minute ${minute}`
    : second > 59 ? `second ${second}`
    : ms > 1000 ? `millisecond ${ms}`
    : null;
  if (bad) throw new Error(`'${text}' is not a valid date: ${bad} is out of range`);
  return Date.UTC(year, month - 1, day, hour, minute, second, ms);
}

/**
 * An integer of 8 or 14 digits whose leading four are a year of 1900..2100 is a calendar value (yyyyMMdd, yyyyMMddHHmmss):
 * converted like its string form, through the calendar validation and `toUtc`; null for any other number, which is Unix time.
 * (A Unix time in those ranges would be a few weeks of 1970 in seconds and the 26th century in milliseconds: no market data.)
 */
function calendarNumber(n, toUtc) {
  if (!Number.isInteger(n) || n < 0) return null;
  const s = String(n);
  if (s.length !== 8 && s.length !== 14) return null;
  const year = +s.slice(0, 4);
  if (year < 1900 || year > 2100) return null;
  if (s.length === 8) return toUtc(calendarUtc(s, year, +s.slice(4, 6), +s.slice(6, 8)));
  return toUtc(calendarUtc(s, year, +s.slice(4, 6), +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)));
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
  return calendarUtc(s, v.y, v.M, v.d, v.H, v.m, v.s, v.f);
}

// ---- the engine job -----------------------------------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {object} o.exports      engine exports (SymbolInfo, WriteData)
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
 * @param {string} [o.import.sheet]
 * @param {number} [o.import.batchRows]     rows per read batch and records per WriteData call (default 50 000)
 * @param {boolean} [o.import.overwrite]
 * @param {boolean} [o.import.verbose]      progress lines (rows read, points written, elapsed) per batch
 */
export async function runImportJob({ exports, log, import: options }) {
  const { files, format, columns, map = {}, securityType, market, resolution, dataType, ticker, timeZone = 'data', timeFormat, barTime, priceScale, delimiter, sheet, batchRows = DEFAULT_BATCH_ROWS, overwrite, verbose, hostTimeZone } = options;
  const summary = { files: 0, points: 0, rows: 0, skipped: 0, duplicates: 0, symbols: [], written: [], zoneWarnings: [] };
  // per symbol: how many times came as a wall clock, how many records in all, and the session check over the first records
  const zoneChecks = new Map();
  const startedAt = Date.now();
  const infos = new Map();
  const symbolInfo = (value) => {
    let info = infos.get(value);
    if (!info) {
      info = JSON.parse(exports.SymbolInfo(JSON.stringify({ value, market, securityType })));
      infos.set(value, info);
    }
    return info;
  };
  const zoneFor = (info) => (timeZone === 'data' ? info.dataTimeZone : timeZone === 'exchange' ? info.exchangeTimeZone : timeZone);
  const converter = (zone) => (isUtcZone(zone) ? (ms) => ms : (ms) => zonedTimeToUtc(ms, zone));
  const progress = (message) => { if (verbose) log('Trace', `data import: ${message}`); };
  // --overwrite: the first write into a LEAN file replaces it, every later one of this job merges into what the job wrote. The
  // file is one per symbol and calendar day of the data time zone at tick, second and minute resolution, one per symbol at hour
  // and daily; the set is the job's, not a file's or a batch's. It used to be reset per input file with its first flush taking
  // Overwrite whatever the file, so two files of one ticker (a directory of yearly files at daily resolution) left the data of
  // the last one only, and a later batch of one file merged its days into the stale rows the first batch had not replaced
  const perDayFiles = resolution !== 'Hour' && resolution !== 'Daily';
  const overwritten = new Set(); // "<symbol>" or "<symbol>|<day>" of the files this job has written
  const writePlan = (records, value, zone) => {
    if (!overwrite) return [[records, 'Merge']];
    const policyOf = (key) => { const first = !overwritten.has(key); overwritten.add(key); return first ? 'Overwrite' : 'Merge'; };
    if (!perDayFiles) return [[records, policyOf(value)]];
    const plan = [];
    for (const [day, start, end] of localDayRuns(records, zone)) {
      const policy = policyOf(`${value}|${day}`);
      const last = plan[plan.length - 1];
      if (last && last[1] === policy) last[0] = last[0].concat(records.slice(start, end));
      else plan.push([records.slice(start, end), policy]);
    }
    return plan;
  };

  for (const file of files) {
    const name = path.basename(file);
    const size = fs.statSync(file).size;
    const fileStart = Date.now();
    progress(`${name}: reading (${formatBytes(size)}${detectCompression(file) ? ', gzip' : ''}, ${detectFormat(file, format)})`);
    summary.files++;
    const defaultSymbol = name.replace(/\.(gz|gzip)$/i, '').replace(/\.[^.]+$/, '').toUpperCase();
    const fixedSymbol = ticker ?? null;
    // pending records per symbol, flushed when a symbol reaches batchRows records and at the end of the file
    const pending = new Map();
    const fileStats = { rows: 0, points: 0, skipped: 0, duplicates: 0, writes: 0 };
    let roles = null;
    let kind = null;
    let tickType = null;
    let lastProgress = Date.now();

    const flush = (value) => {
      const records = pending.get(value);
      if (!records || !records.length) return;
      pending.delete(value);
      const info = symbolInfo(value);
      const symbol = { value: info.value, id: info.id, market: info.market, securityType: info.securityType };
      if (!summary.symbols.includes(info.value)) summary.symbols.push(info.value);
      records.sort((a, b) => a.time - b.time);
      const unique = kind === 'ticks' ? records : dedupeByTime(records);
      fileStats.duplicates += records.length - unique.length;
      for (const [part, policy] of writePlan(unique, value, zoneFor(info))) {
        const packed = packHistory({ resolution, tickType, periodMs: RESOLUTION_MS[resolution], kind }, { kind, bars: part });
        if (!packed || !packed.values.length) continue;
        const written = JSON.parse(exports.WriteData(JSON.stringify({ symbol, resolution, tickType, kind, exchangeTime: false, writePolicy: policy }), Float64Array.from(packed.values)));
        fileStats.points += written.count;
        fileStats.writes++;
        if (written.path && !summary.written.includes(written.path)) summary.written.push(written.path);
        progress(`${name} → ${info.value} ${tickType} ${resolution} ${written.first}..${written.last}: ${written.count} data points${written.path ? ` → ${written.path}` : ''}${overwrite ? ` (${policy.toLowerCase()})` : ''}`);
      }
    };

    for await (const batch of readBatches(file, { format, columns, delimiter, sheet, batchRows })) {
      if (!batch.rows.length) continue;
      if (!roles) {
        roles = resolveRoles(batch.columns, map);
        kind = inferKind(roles, { resolution, dataType });
        tickType = inferTickType(roles, kind, dataType);
        progress(`${name}: columns ${batch.columns.join(', ')}; ${kind === 'tradeBars' ? 'trade bars' : kind === 'quoteBars' ? 'quote bars' : 'ticks'} (${Object.entries(roles).map(([r, i]) => `${r}=${batch.columns[i]}`).join(', ')})`);
      } else if (batch.columns.length > Object.keys(roles).length) {
        // a later batch may have grown the column list (JSON records with new keys): keep the roles, indices are stable
      }
      const rowOffset = fileStats.rows;
      let converted;
      if (fixedSymbol || roles.symbol === undefined) {
        const value = fixedSymbol ?? defaultSymbol;
        const toUtc = converter(/^(data|exchange)$/.test(timeZone) ? zoneFor(symbolInfo(value)) : timeZone);
        converted = convertRows(batch, { roles, kind, resolution, dataType, toUtc, timeFormat, barTime, ticker: value, defaultSymbol, priceScale, rowOffset });
      } else {
        // a multi-symbol file: the wall clock zone may depend on the symbol
        const bySymbol = new Map();
        for (const row of batch.rows) {
          const v = row[roles.symbol];
          const sym = v !== null && v !== undefined && String(v).trim() ? String(v).trim() : defaultSymbol;
          let list = bySymbol.get(sym);
          if (!list) bySymbol.set(sym, (list = []));
          list.push(row);
        }
        converted = { groups: new Map(), skipped: 0, wallClock: new Map() };
        for (const [sym, rows] of bySymbol) {
          const toUtc = converter(/^(data|exchange)$/.test(timeZone) ? zoneFor(symbolInfo(sym)) : timeZone);
          const c = convertRows({ columns: batch.columns, rows }, { roles, kind, resolution, dataType, toUtc, timeFormat, barTime, ticker: sym, defaultSymbol, priceScale, rowOffset });
          for (const [k, v] of c.groups) converted.groups.set(k, v);
          for (const [k, v] of c.wallClock) converted.wallClock.set(k, (converted.wallClock.get(k) ?? 0) + v);
          converted.skipped += c.skipped;
        }
      }
      fileStats.rows += batch.rows.length;
      fileStats.skipped += converted.skipped;
      for (const [value, records] of converted.groups) {
        // the session check (round 115): a file whose times are a wall clock of another zone than --timezone (a terminal's export
        // in the user's local time read as New York) lands shifted, and a backtest then drops most of its bars as outside the
        // session, without a word; the first records of every symbol are checked against the exchange's regular hours
        const info = symbolInfo(value);
        if (info.marketHours && !info.alwaysOpen) {
          let check = zoneChecks.get(value);
          if (!check) zoneChecks.set(value, (check = { wallClock: 0, total: 0, sampled: 0, weighted: false, weight: 0, inside: 0, candidates: new Map() }));
          check.total += records.length;
          check.wallClock += converted.wallClock.get(value) ?? 0;
          if (check.sampled < PLAUSIBILITY_SAMPLE) {
            const zone = /^(data|exchange)$/.test(timeZone) ? zoneFor(info) : timeZone;
            const p = zonePlausibility(records, info, zone, [info.exchangeTimeZone, info.dataTimeZone, 'UTC', hostTimeZone], PLAUSIBILITY_SAMPLE - check.sampled);
            check.sampled += p.total; check.weighted ||= p.weighted; check.weight += p.weight; check.inside += p.inside; check.zone = zone;
            for (const c of p.candidates) check.candidates.set(c.zone, (check.candidates.get(c.zone) ?? 0) + c.inside);
          }
        }
        let list = pending.get(value);
        if (!list) pending.set(value, (list = []));
        for (const r of records) list.push(r);
        if (list.length >= batchRows) flush(value);
      }
      if (verbose && Date.now() - lastProgress >= 1000) {
        lastProgress = Date.now();
        progress(`${name}: ${fileStats.rows.toLocaleString('en-US')} rows read, ${fileStats.points.toLocaleString('en-US')} data points written, ${elapsed(fileStart)}`);
      }
    }
    for (const value of [...pending.keys()]) flush(value);
    summary.rows += fileStats.rows;
    summary.points += fileStats.points;
    summary.skipped += fileStats.skipped;
    summary.duplicates += fileStats.duplicates;
    if (!roles) log('Trace', `data import: ${name}: no rows`);
    else progress(`${name}: done — ${fileStats.rows.toLocaleString('en-US')} rows, ${fileStats.points.toLocaleString('en-US')} data points in ${fileStats.writes} write(s)${fileStats.skipped ? `, ${fileStats.skipped} skipped` : ''}${fileStats.duplicates ? `, ${fileStats.duplicates} duplicate time(s) dropped` : ''}, ${elapsed(fileStart)}`);
    if (fileStats.skipped && !verbose) log('Trace', `data import: ${name}: ${fileStats.skipped} row(s) without time or price skipped`);
  }
  for (const [value, check] of zoneChecks) {
    const info = symbolInfo(value);
    const warning = zoneWarning({
      symbol: info.value, resolution, zone: check.zone, wallClock: check.wallClock, total: check.total, alwaysOpen: info.alwaysOpen,
      plausibility: { total: check.sampled, weighted: check.weighted, weight: check.weight, inside: check.inside, candidates: [...check.candidates].map(([zone, inside]) => ({ zone, inside })) },
    });
    if (warning) { summary.zoneWarnings.push(warning); log("Error", `data import: ${warning}`); }
  }
  summary.elapsedMs = Date.now() - startedAt;
  return summary;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function elapsed(since) {
  const s = (Date.now() - since) / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

function isUtcZone(zone) {
  return /^(utc|z|gmt)$/i.test(String(zone));
}

const DAY_MS = 86_400_000;

/**
 * The runs of consecutive records (sorted by `time`, UTC ms) that fall on one calendar day of `zone`: [day, start, end) with the
 * day as a count of days since the epoch of that zone's clock. One time zone lookup per day, not per record.
 */
export function* localDayRuns(records, zone) {
  const utc = isUtcZone(zone);
  let i = 0;
  while (i < records.length) {
    const t = records[i].time;
    const day = Math.floor((utc ? t : t + tzOffsetMs(t, zone)) / DAY_MS);
    const nextMidnight = utc ? (day + 1) * DAY_MS : zonedTimeToUtc((day + 1) * DAY_MS, zone);
    let j = i + 1;
    while (j < records.length && records[j].time < nextMidnight) j++;
    yield [day, i, j];
    i = j;
  }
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
