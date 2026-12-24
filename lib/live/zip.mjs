/**
 * Minimal zip reader for LEAN data files (one or a few stored/deflated entries): returns {name → Buffer}.
 * Enough for replays from the data folder without a zip dependency.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

export function readZipEntries(file) {
  // a path, or the bytes of a zip already in memory (Buffer, Uint8Array or ArrayBuffer: e.g. the body of an HTTP download)
  const buf = Buffer.isBuffer(file) ? file
    : file instanceof Uint8Array ? Buffer.from(file.buffer, file.byteOffset, file.byteLength)
    : file instanceof ArrayBuffer ? Buffer.from(file)
    : fs.readFileSync(file);
  const entries = {};
  // end of central directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: end of central directory not found');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('zip: bad central directory entry');
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = buf.subarray(dataStart, dataStart + compressedSize);
    entries[name] = method === 8 ? zlib.inflateRawSync(data) : method === 0 ? Buffer.from(data) : (() => { throw new Error(`zip: unsupported compression method ${method}`); })();
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Lines of the first csv in a LEAN zip ("" when the file does not exist) */
export function readLeanCsv(file) {
  if (!fs.existsSync(file)) return [];
  const entries = readZipEntries(file);
  const name = Object.keys(entries).find((n) => n.endsWith('.csv')) ?? Object.keys(entries)[0];
  return entries[name].toString('utf8').split(/\r?\n/).filter((l) => l.length);
}

/**
 * Wall clock of an IANA time zone → UTC instant (ms). `localMs` is the local date/time encoded as if it were UTC
 * (Date.UTC(y, m, d, h, mi)). Iterates on the offset (two passes cover DST transitions).
 */
export function zonedTimeToUtc(localMs, timeZone) {
  let utc = localMs;
  for (let i = 0; i < 3; i++) {
    const offset = tzOffsetMs(utc, timeZone);
    const next = localMs - offset;
    if (next === utc) break;
    utc = next;
  }
  return utc;
}

/** offset (ms) of the zone at the UTC instant: local = utc + offset */
export function tzOffsetMs(utcMs, timeZone) {
  const fmt = formatterFor(timeZone);
  const parts = Object.fromEntries(fmt.formatToParts(new Date(utcMs)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

const formatters = new Map();
function formatterFor(timeZone) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(timeZone, f);
  }
  return f;
}
