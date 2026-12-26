/**
 * Equivalence of a C# algorithm run and its TypeScript port beyond the statistics: both runs on the same data must
 * produce the same order events, orders (the tag excepted: ports translate the Python tag texts), engine charts (the
 * equity curve point by point), profit/loss and data counters. The log is reported, not asserted: the Python twins the
 * ports come from log differently from the C# originals (extra debug lines, other texts, other number formats), so the
 * number of lines per timestamp and the differing texts go to the report, where a changed control flow shows up.
 */
import fs from 'node:fs';
import path from 'node:path';

const ENGINE_CHARTS = new Set(['Strategy Equity', 'Benchmark', 'Drawdown', 'Exposure', 'Portfolio Turnover', 'Capacity', 'Assets Sales Volume', 'Portfolio Margin']);
// lines whose presence or time depends on the wall clock, not on the algorithm
const SKIP_LOG = /^(Launching analysis for |Algorithm Id:\(.*\) completed in |Processing algorithm warm-up request )/;

function readJson(dir, name) {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function readLog(dir, algorithm) {
  const file = path.join(dir, `${algorithm}-log.txt`);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !SKIP_LOG.test(l.slice(20)));
}

/** numbers to 6 significant digits, booleans lower case, whitespace collapsed: the comparison of texts across languages */
export function normalizeLogLine(line) {
  return line.replace(/\s+/g, ' ').trim()
    .replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null')
    .replace(/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g, (m) => { const n = Number(m); return Number.isFinite(n) ? String(Number(n.toPrecision(6))) : m; });
}

/**
 * Deep equality with a tolerance on numbers: LEAN computes prices in decimal, a port's model returns a double (a slippage, a
 * stop price), so the last digits of a price or a profit can differ by 1e-13; a real divergence is orders of magnitude larger.
 */
const TOLERANCE = 1e-9;
export function same(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a); const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && same(a[k], b[k]));
}

function diffList(label, a, b, { limit = 5, describe = (x) => JSON.stringify(x) } = {}) {
  const problems = [];
  if (a.length !== b.length) problems.push(`${label}: ${a.length} in C#, ${b.length} in TypeScript`);
  let shown = 0;
  for (let i = 0; i < Math.min(a.length, b.length) && shown < limit; i++) {
    if (!same(a[i], b[i])) { problems.push(`${label}[${i}]: C# ${describe(a[i])} | TypeScript ${describe(b[i])}`); shown++; }
  }
  return problems;
}

function sortedEntries(obj) {
  return Object.entries(obj ?? {}).sort(([a], [b]) => (Number(a) || 0) - (Number(b) || 0) || a.localeCompare(b));
}

function seriesPoints(chart) {
  const out = {};
  for (const [name, series] of Object.entries(chart?.series ?? {})) out[name] = (series.values ?? []).map((p) => Array.isArray(p) ? p : [p.x, p.y]);
  return out;
}

/**
 * Compares the artifacts of a C# run and a TypeScript run of the same algorithm (both written by RegressionResultHandler).
 * Returns { problems, info }: problems fail the test, info is reported (texts of the algorithm's own log lines, tags, custom charts).
 */
export function compareRuns(algorithm, csDir, tsDir, waivers = {}, summaries = null) {
  const problems = [];
  const info = [];
  const waived = (check) => waivers[check] ? (info.push(`${check} waived: ${waivers[check]}`), true) : false;
  if (summaries) {
    for (const key of ['dataPoints', 'algorithmHistoryDataPoints', 'status']) {
      if (summaries.cs?.[key] !== summaries.ts?.[key] && !waived(key)) problems.push(`${key}: C# ${summaries.cs?.[key]} | TypeScript ${summaries.ts?.[key]}`);
    }
  }

  const csResult = readJson(csDir, `${algorithm}.json`);
  const tsResult = readJson(tsDir, `${algorithm}.json`);
  if (!csResult || !tsResult) return { problems: [`result file missing: C# ${!!csResult}, TypeScript ${!!tsResult}`], info };

  // statistics, runtime statistics, profit/loss, trade statistics
  // closed trades carry a random GUID
  const stripIds = (x) => x && typeof x === 'object' ? (Array.isArray(x) ? x.map(stripIds) : Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'id').map(([k, v]) => [k, stripIds(v)]))) : x;
  for (const key of ['statistics', 'runtimeStatistics', 'profitLoss', 'totalPerformance']) {
    const a = stripIds(csResult[key] ?? null); const b = stripIds(tsResult[key] ?? null);
    if (!same(a, b) && !waived(key)) {
      const diffs = [];
      const flat = (o, prefix = '') => Object.entries(o ?? {}).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? flat(v, `${prefix}${k}.`) : [[prefix + k, v]]);
      const ma = new Map(flat(a)); const mb = new Map(flat(b));
      for (const [k, v] of ma) if (!same(mb.get(k), v)) diffs.push(`${k}: C# ${JSON.stringify(v)} | TypeScript ${JSON.stringify(mb.get(k))}`);
      for (const [k, v] of mb) if (!ma.has(k)) diffs.push(`${k}: only in TypeScript (${JSON.stringify(v)})`);
      problems.push(`${key} differ: ${diffs.slice(0, 6).join('; ')}${diffs.length > 6 ? ` (+${diffs.length - 6})` : ''}`);
    }
  }

  // order events: the whole sequence without the message (a text the algorithm's models write); messages reported
  const csEvents = readJson(csDir, `${algorithm}-order-events.json`) ?? [];
  const tsEvents = readJson(tsDir, `${algorithm}-order-events.json`) ?? [];
  const noMessage = ({ message, ...rest }) => rest;
  if (!waived('orderEvents')) problems.push(...diffList('order events', csEvents.map(noMessage), tsEvents.map(noMessage), { describe: (e) => `#${e.orderId}/${e.orderEventId} ${e.status} ${e.symbolValue} ${e.fillQuantity}@${e.fillPrice} ${e.time}` }));
  const messageDiffs = csEvents.filter((e, i) => tsEvents[i] && (tsEvents[i].message ?? '') !== (e.message ?? ''));
  if (messageDiffs.length) info.push(`order event messages differ on ${messageDiffs.length} event(s), e.g. C# ${JSON.stringify(messageDiffs[0].message)} | TypeScript ${JSON.stringify(tsEvents[csEvents.indexOf(messageDiffs[0])].message)}`);

  // orders without the tag; tags reported
  const strip = ([, o]) => { const { tag, ...rest } = o; return rest; };
  const csOrders = sortedEntries(csResult.orders); const tsOrders = sortedEntries(tsResult.orders);
  if (!waived('orders')) problems.push(...diffList('orders', csOrders.map(strip), tsOrders.map(strip), { describe: (o) => `#${o.id} ${o.symbol?.value} ${o.quantity}@${o.price} status ${o.status} ${o.time}` }));
  const tagDiffs = csOrders.filter(([id, o], i) => tsOrders[i] && tsOrders[i][1].tag !== o.tag).length;
  if (tagDiffs) info.push(`order tags differ on ${tagDiffs} order(s), e.g. C# ${JSON.stringify(csOrders.find(([, o], i) => tsOrders[i] && tsOrders[i][1].tag !== o.tag)?.[1].tag)}`);

  // charts: the engine's exactly, the algorithm's own by name and point count
  const csCharts = csResult.charts ?? {}; const tsCharts = tsResult.charts ?? {};
  for (const name of new Set([...Object.keys(csCharts), ...Object.keys(tsCharts)])) {
    const a = seriesPoints(csCharts[name]); const b = seriesPoints(tsCharts[name]);
    if (ENGINE_CHARTS.has(name)) {
      if (waived('charts') || waived(`chart:${name}`)) continue;
      for (const series of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const pa = a[series] ?? []; const pb = b[series] ?? [];
        if (!same(pa, pb)) {
          const i = pa.findIndex((p, j) => !same(p, pb[j]));
          problems.push(`chart '${name}'/'${series}': ${pa.length} vs ${pb.length} points${i >= 0 ? `, first difference at ${i}: C# ${JSON.stringify(pa[i])} | TypeScript ${JSON.stringify(pb[i])}` : ''}`);
        }
      }
    } else {
      const sa = Object.entries(a).map(([s, p]) => `${s}:${p.length}`).join(','); const sb = Object.entries(b).map(([s, p]) => `${s}:${p.length}`).join(',');
      if (sa !== sb) info.push(`chart '${name}': C# [${sa}] | TypeScript [${sb}]`);
    }
  }

  // log: the same number of lines at every timestamp; the texts reported
  const csLog = readLog(csDir, algorithm); const tsLog = readLog(tsDir, algorithm);
  const byTime = (lines) => { const m = new Map(); for (const l of lines) { const t = l.slice(0, 19); m.set(t, (m.get(t) ?? 0) + 1); } return m; };
  const ca = byTime(csLog); const cb = byTime(tsLog);
  const countDiffs = [...new Set([...ca.keys(), ...cb.keys()])].sort().filter((t) => ca.get(t) !== cb.get(t));
  if (countDiffs.length) {
    info.push(`log lines per timestamp differ at ${countDiffs.length} time(s) (${csLog.length} vs ${tsLog.length} lines): ${countDiffs.slice(0, 3).map((t) => `${t} C# ${ca.get(t) ?? 0}/TypeScript ${cb.get(t) ?? 0}`).join('; ')}`);
  }
  const na = csLog.map(normalizeLogLine); const nb = tsLog.map(normalizeLogLine);
  let textDiffs = 0; const samples = [];
  for (let i = 0; i < Math.min(na.length, nb.length); i++) if (na[i] !== nb[i]) { textDiffs++; if (samples.length < 3) samples.push(`C# ${csLog[i].slice(0, 160)} | TypeScript ${tsLog[i].slice(0, 160)}`); }
  if (textDiffs) info.push(`${textDiffs} log line(s) differ in text (numbers to 6 digits): ${samples.join(' || ')}`);

  return { problems, info, logDiff: textDiffs ? csLog.map((l, i) => na[i] !== nb[i] ? `- ${l}\n+ ${tsLog[i] ?? ''}` : null).filter(Boolean).join('\n') : '' };
}
