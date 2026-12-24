/**
 * Minimal streaming reader of Excel workbooks (.xlsx/.xlsm: Office Open XML) without a dependency: the zip directory is
 * read from the tail of the file, the sheet XML is inflated as a stream and scanned row by row, so a sheet of a million
 * rows is never held as one string. Shared strings and the styles (to tell date-formatted numbers) are loaded whole.
 *
 * Cell values: numbers → number; shared/inline strings → string; booleans → boolean; errors → null; numbers in a
 * date number format and ISO date cells (t="d") → WallClock (the Excel clock has no time zone).
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

/** A date/time without a time zone, as Excel stores it: `localMs` is the wall clock encoded as UTC ms */
export class WallClock {
  constructor(localMs) { this.localMs = localMs; }
  toString() { return new Date(this.localMs).toISOString().replace('Z', ''); }
}

// ---- zip ----------------------------------------------------------------------------------------------------------------

/** central directory of a zip file: name → {method, compressedSize, size, dataStart} */
export async function zipDirectory(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailLength = Math.min(size, 65_557 + 22);
    const tail = Buffer.alloc(tailLength);
    await fh.read(tail, 0, tailLength, size - tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('zip64 archives are not supported');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const entries = {};
    let offset = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(offset) !== 0x02014b50) throw new Error('bad central directory entry');
      const method = cd.readUInt16LE(offset + 10);
      const compressedSize = cd.readUInt32LE(offset + 20);
      const uncompressedSize = cd.readUInt32LE(offset + 24);
      const nameLength = cd.readUInt16LE(offset + 28);
      const extraLength = cd.readUInt16LE(offset + 30);
      const commentLength = cd.readUInt16LE(offset + 32);
      const localOffset = cd.readUInt32LE(offset + 42);
      const name = cd.toString('utf8', offset + 46, offset + 46 + nameLength);
      // the local header repeats name/extra with possibly different extra length
      const local = Buffer.alloc(30);
      await fh.read(local, 0, 30, localOffset);
      if (local.readUInt32LE(0) !== 0x04034b50) throw new Error(`bad local header of ${name}`);
      const dataStart = localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      entries[name] = { method, compressedSize, size: uncompressedSize, dataStart };
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    await fh.close();
  }
}

/** a readable stream of an entry's uncompressed bytes */
export function zipEntryStream(file, entry) {
  const raw = fs.createReadStream(file, { start: entry.dataStart, end: entry.dataStart + entry.compressedSize - 1 });
  if (entry.method === 0) return raw;
  if (entry.method === 8) return raw.pipe(zlib.createInflateRaw());
  throw new Error(`unsupported zip compression method ${entry.method}`);
}

async function readEntryText(file, entry) {
  const chunks = [];
  for await (const chunk of zipEntryStream(file, entry)) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// ---- workbook parts -----------------------------------------------------------------------------------------------------

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export function decodeXml(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTITIES[e] ?? m;
  });
}

function attr(tag, name) {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : undefined;
}

/** text of an element with <t> runs (shared string items, inline strings, rich text) */
function textRuns(xml) {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(xml))) out += decodeXml(m[1] ?? '');
  return out;
}

/** sheets of the workbook in order: [{name, path}] */
export async function workbookSheets(file, entries) {
  const workbook = entries['xl/workbook.xml'];
  if (!workbook) throw new Error('not an Excel workbook (no xl/workbook.xml)');
  const wbXml = await readEntryText(file, workbook);
  const rels = entries['xl/_rels/workbook.xml.rels'] ? await readEntryText(file, entries['xl/_rels/workbook.xml.rels']) : '';
  const targets = {};
  for (const m of rels.matchAll(/<Relationship\s[^>]*\/?>/g)) {
    const id = attr(m[0], 'Id');
    let target = attr(m[0], 'Target') ?? '';
    if (target.startsWith('/')) target = target.slice(1);
    else if (!target.startsWith('xl/')) target = `xl/${target}`;
    if (id) targets[id] = target.replace(/\/\.\.\//g, '/').replace(/^xl\/\.\.\//, '');
  }
  const sheets = [];
  for (const m of wbXml.matchAll(/<sheet\s[^>]*\/?>/g)) {
    const name = attr(m[0], 'name') ?? `Sheet${sheets.length + 1}`;
    const rid = attr(m[0], 'r:id') ?? attr(m[0], 'id');
    let target = rid ? targets[rid] : undefined;
    if (!target || !entries[target]) {
      const sheetId = attr(m[0], 'sheetId') ?? String(sheets.length + 1);
      target = `xl/worksheets/sheet${sheetId}.xml`;
    }
    sheets.push({ name, path: target, hidden: /\sstate="(hidden|veryHidden)"/.test(m[0]) });
  }
  if (!sheets.length) throw new Error('the workbook has no sheets');
  return sheets;
}

export async function sharedStrings(file, entries) {
  const entry = entries['xl/sharedStrings.xml'];
  if (!entry) return [];
  const xml = await readEntryText(file, entry);
  const out = [];
  for (const m of xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) out.push(m[1] ? textRuns(m[1]) : '');
  return out;
}

/** built-in number formats that are dates/times (ECMA-376 §18.8.30) */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** whether a number format code displays a date or time: y/m/d/h/s tokens outside quotes, brackets and escapes */
export function isDateFormat(code) {
  if (!code) return false;
  let s = code.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '').replace(/_./g, '');
  // the first section only (positive numbers)
  s = s.split(';')[0];
  if (/general/i.test(s)) return false;
  return /[ymdhs]/i.test(s) && !/[#0?]/.test(s.replace(/\bAM\/PM\b|A\/P/gi, ''));
}

/** style index → is a date style */
export async function dateStyles(file, entries) {
  const entry = entries['xl/styles.xml'];
  if (!entry) return [];
  const xml = await readEntryText(file, entry);
  const custom = {};
  const numFmts = /<numFmts[^>]*>([\s\S]*?)<\/numFmts>/.exec(xml)?.[1] ?? '';
  for (const m of numFmts.matchAll(/<numFmt\s[^>]*\/?>/g)) {
    const id = Number(attr(m[0], 'numFmtId'));
    custom[id] = isDateFormat(attr(m[0], 'formatCode'));
  }
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  const out = [];
  for (const m of xfs.matchAll(/<xf\s[^>]*\/?>|<xf\s[^>]*>[\s\S]*?<\/xf>/g)) {
    const id = Number(attr(m[0], 'numFmtId') ?? 0);
    out.push(custom[id] ?? BUILTIN_DATE_FORMATS.has(id));
  }
  return out;
}

export function columnIndex(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

const EXCEL_EPOCH_DAYS = 25_569; // 1970-01-01 as an Excel serial (1900 system)
const DAY_MS = 86_400_000;
export function excelSerialToWallClock(serial, date1904 = false) {
  const days = date1904 ? serial + 1462 : serial;
  return new WallClock(Math.round((days - EXCEL_EPOCH_DAYS) * DAY_MS));
}

// ---- rows ---------------------------------------------------------------------------------------------------------------

/**
 * Rows of a sheet as arrays (gaps are null), streamed from the sheet XML.
 * @param {string} file
 * @param {{sheet?: string|number}} [options]   sheet name or 1-based index (default: the first visible sheet)
 * @returns {AsyncGenerator<any[]>}
 */
export async function* readXlsxRows(file, { sheet } = {}) {
  const entries = await zipDirectory(file);
  const sheets = await workbookSheets(file, entries);
  let chosen;
  if (sheet === undefined || sheet === null || sheet === '') chosen = sheets.find((s) => !s.hidden) ?? sheets[0];
  else if (/^\d+$/.test(String(sheet))) chosen = sheets[Number(sheet) - 1];
  else chosen = sheets.find((s) => s.name === String(sheet)) ?? sheets.find((s) => s.name.toLowerCase() === String(sheet).toLowerCase());
  if (!chosen) throw new Error(`the workbook has no sheet '${sheet}' (sheets: ${sheets.map((s) => s.name).join(', ')})`);
  const entry = entries[chosen.path];
  if (!entry) throw new Error(`the workbook part '${chosen.path}' of sheet '${chosen.name}' is missing`);
  const [strings, styles] = await Promise.all([sharedStrings(file, entries), dateStyles(file, entries)]);
  const date1904 = /<workbookPr[^>]*\sdate1904="(1|true)"/.test(await readEntryText(file, entries['xl/workbook.xml']));

  const decoder = new TextDecoder('utf-8');
  let buf = '';
  let expectedRow = 1;
  for await (const chunk of zipEntryStream(file, entry)) {
    buf += decoder.decode(chunk, { stream: true });
    let pos = 0;
    for (;;) {
      const start = buf.indexOf('<row', pos);
      if (start < 0) break;
      // a self-closing <row .../> or a full <row ...>...</row>
      const tagEnd = buf.indexOf('>', start);
      if (tagEnd < 0) break;
      let end;
      if (buf[tagEnd - 1] === '/') end = tagEnd + 1;
      else {
        const close = buf.indexOf('</row>', tagEnd);
        if (close < 0) break;
        end = close + 6;
      }
      const rowXml = buf.slice(start, end);
      const rowNumber = Number(attr(rowXml.slice(0, tagEnd - start + 1), 'r') ?? expectedRow);
      // empty rows between data rows come out as empty arrays so the row numbers stay aligned
      while (expectedRow < rowNumber) { yield []; expectedRow++; }
      yield parseRow(rowXml, strings, styles, date1904);
      expectedRow = rowNumber + 1;
      pos = end;
    }
    buf = buf.slice(pos);
  }
}

function parseRow(rowXml, strings, styles, date1904) {
  const cells = [];
  const re = /<c\s([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  let col = 0;
  while ((m = re.exec(rowXml))) {
    const head = ` ${m[1]}`;
    const ref = attr(head, 'r');
    if (ref) col = columnIndex(ref);
    while (cells.length < col) cells.push(null);
    const type = attr(head, 't') ?? 'n';
    const body = m[3] ?? '';
    let value = null;
    if (type === 'inlineStr') value = textRuns(body);
    else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (v !== undefined) {
        const text = decodeXml(v);
        if (type === 's') value = strings[Number(text)] ?? '';
        else if (type === 'str') value = text;
        else if (type === 'b') value = text === '1';
        else if (type === 'e') value = null;
        else if (type === 'd') value = isoToWallClock(text);
        else {
          const n = Number(text);
          const styleIndex = Number(attr(head, 's') ?? -1);
          value = styleIndex >= 0 && styles[styleIndex] ? excelSerialToWallClock(n, date1904) : n;
        }
      }
    }
    cells.push(value);
    col++;
  }
  return cells;
}

function isoToWallClock(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?/.exec(text);
  if (!m) return text;
  return new WallClock(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), m[7] ? Math.round(Number(`0.${m[7]}`) * 1000) : 0));
}
