/**
 * Minimal SVG charting for the backtest report (no dependencies): line charts with a date axis, bar charts, histogram,
 * monthly-returns heatmap table and a pie chart. Each function returns an SVG string; `dataUri` wraps it for <img src>.
 */

export const COLORS = {
  backtest: '#F5AE29',   // LEAN report orange
  benchmark: '#A6A6A6',
  live: '#00BFFF',
  positive: '#2ECC71',
  negative: '#E74C3C',
  grid: '#E6E6E6',
  axis: '#666666',
  text: '#333333',
  series: ['#F5AE29', '#5B9BD5', '#70AD47', '#ED7D31', '#A5A5A5', '#4472C4', '#FFC000', '#9E480E', '#636363', '#997300'],
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function dataUri(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const rough = span / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(12));
  return ticks;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dateLabel(ms, spanMs) {
  const d = new Date(ms);
  if (spanMs > 3 * 365 * 86_400_000) return String(d.getUTCFullYear());
  if (spanMs > 90 * 86_400_000) return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

function dateTicks(min, max, count = 6) {
  if (max <= min) return [min];
  const span = max - min;
  const out = [];
  for (let i = 0; i <= count; i++) out.push(min + (span * i) / count);
  return out;
}

const fmt = (v, unit) => {
  const s = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
  return unit === '%' ? `${s}%` : unit === '$' ? `$${s}` : s;
};

/**
 * @param {Array<{name: string, color: string, points: Array<[number, number]>, dashed?: boolean, area?: boolean}>} series  [ms, value]
 * @param {{width?: number, height?: number, unit?: string, title?: string, zeroLine?: boolean, bands?: Array<{from: number, to: number, color?: string}>}} [o]
 */
export function lineChart(series, { width = 1100, height = 420, unit = '', zeroLine = true, bands = [], yMin, yMax } = {}) {
  const m = { top: 20, right: 30, bottom: 50, left: 70 };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  const all = series.flatMap((s) => s.points);
  if (!all.length) return emptyChart(width, height);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]).filter(Number.isFinite);
  const x0 = Math.min(...xs); const x1 = Math.max(...xs);
  let lo = yMin ?? Math.min(...ys, zeroLine ? 0 : Infinity); let hi = yMax ?? Math.max(...ys, zeroLine ? 0 : -Infinity);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
  const X = (t) => m.left + (x1 === x0 ? w / 2 : ((t - x0) / (x1 - x0)) * w);
  const Y = (v) => m.top + h - ((v - lo) / (hi - lo)) * h;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Roboto, Arial, sans-serif" font-size="12">`;
  out += `<rect width="${width}" height="${height}" fill="#FFFFFF"/>`;
  for (const b of bands) out += `<rect x="${X(Math.max(b.from, x0))}" y="${m.top}" width="${Math.max(0, X(Math.min(b.to, x1)) - X(Math.max(b.from, x0)))}" height="${h}" fill="${b.color ?? '#FDECEA'}"/>`;
  for (const t of niceTicks(lo, hi)) {
    out += `<line x1="${m.left}" x2="${m.left + w}" y1="${Y(t)}" y2="${Y(t)}" stroke="${COLORS.grid}"/>`;
    out += `<text x="${m.left - 8}" y="${Y(t) + 4}" text-anchor="end" fill="${COLORS.axis}">${esc(fmt(t, unit))}</text>`;
  }
  for (const t of dateTicks(x0, x1)) out += `<text x="${X(t)}" y="${m.top + h + 20}" text-anchor="middle" fill="${COLORS.axis}">${esc(dateLabel(t, x1 - x0))}</text>`;
  if (zeroLine && lo < 0 && hi > 0) out += `<line x1="${m.left}" x2="${m.left + w}" y1="${Y(0)}" y2="${Y(0)}" stroke="${COLORS.axis}" stroke-width="1"/>`;
  out += `<line x1="${m.left}" x2="${m.left + w}" y1="${m.top + h}" y2="${m.top + h}" stroke="${COLORS.axis}"/>`;
  for (const s of series) {
    const pts = s.points.filter((p) => Number.isFinite(p[1]));
    if (!pts.length) continue;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    if (s.area) out += `<path d="${d}L${X(pts[pts.length - 1][0]).toFixed(1)},${Y(0).toFixed(1)}L${X(pts[0][0]).toFixed(1)},${Y(0).toFixed(1)}Z" fill="${s.color}" fill-opacity="0.25" stroke="none"/>`;
    out += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.8}"${s.dashed ? ' stroke-dasharray="6,4"' : ''}/>`;
  }
  // legend
  let lx = m.left + 10;
  for (const s of series) {
    out += `<rect x="${lx}" y="${m.top + h + 32}" width="14" height="4" fill="${s.color}"/><text x="${lx + 20}" y="${m.top + h + 37}" fill="${COLORS.text}">${esc(s.name)}</text>`;
    lx += 20 + s.name.length * 7 + 24;
  }
  return out + '</svg>';
}

/**
 * @param {Array<{label: string, value: number, color?: string}>} bars
 * @param {{width?: number, height?: number, unit?: string, baseline?: boolean}} [o]
 */
export function barChart(bars, { width = 560, height = 400, unit = '%', labelEvery = 1 } = {}) {
  const m = { top: 20, right: 20, bottom: 50, left: 60 };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  if (!bars.length) return emptyChart(width, height);
  const vals = bars.map((b) => b.value);
  let lo = Math.min(0, ...vals); let hi = Math.max(0, ...vals);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const Y = (v) => m.top + h - ((v - lo) / (hi - lo)) * h;
  const slot = w / bars.length;
  const bw = Math.max(1, Math.min(40, slot * 0.7));
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Roboto, Arial, sans-serif" font-size="12"><rect width="${width}" height="${height}" fill="#FFFFFF"/>`;
  for (const t of niceTicks(lo, hi)) {
    out += `<line x1="${m.left}" x2="${m.left + w}" y1="${Y(t)}" y2="${Y(t)}" stroke="${COLORS.grid}"/>`;
    out += `<text x="${m.left - 8}" y="${Y(t) + 4}" text-anchor="end" fill="${COLORS.axis}">${esc(fmt(t, unit))}</text>`;
  }
  out += `<line x1="${m.left}" x2="${m.left + w}" y1="${Y(0)}" y2="${Y(0)}" stroke="${COLORS.axis}"/>`;
  bars.forEach((b, i) => {
    const x = m.left + slot * i + (slot - bw) / 2;
    const y0 = Y(0); const y1 = Y(b.value);
    out += `<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.abs(y1 - y0).toFixed(1)}" fill="${b.color ?? (b.value >= 0 ? COLORS.positive : COLORS.negative)}"/>`;
    if (i % labelEvery === 0) out += `<text x="${(x + bw / 2).toFixed(1)}" y="${m.top + h + 18}" text-anchor="middle" fill="${COLORS.axis}">${esc(b.label)}</text>`;
  });
  return out + '</svg>';
}

/** histogram of values (fractions) in `bins` equal-width buckets */
export function histogram(values, { width = 560, height = 400, bins = 20 } = {}) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return emptyChart(width, height, 'No closed trades');
  const lo = Math.min(...v); const hi = Math.max(...v);
  const span = hi - lo || Math.abs(lo) || 1;
  const step = span / bins;
  const counts = new Array(bins).fill(0);
  for (const x of v) counts[Math.min(bins - 1, Math.max(0, Math.floor((x - lo) / step)))]++;
  const bars = counts.map((c, i) => ({ label: `${((lo + step * (i + 0.5)) * 100).toFixed(1)}%`, value: c, color: lo + step * (i + 0.5) >= 0 ? COLORS.positive : COLORS.negative }));
  return barChart(bars, { width, height, unit: '', labelEvery: Math.ceil(bins / 6) });
}

/** monthly returns heatmap: rows = years, columns = months, cells colored by sign/size */
export function monthlyHeatmap(byYear, { width = 560, height = 400 } = {}) {
  const years = Object.keys(byYear).sort();
  if (!years.length) return emptyChart(width, height);
  const m = { top: 30, right: 20, bottom: 20, left: 50 };
  const cw = (width - m.left - m.right) / 12;
  const ch = Math.min(60, (height - m.top - m.bottom) / years.length);
  const all = years.flatMap((y) => Object.values(byYear[y])).filter(Number.isFinite);
  const maxAbs = Math.max(0.0001, ...all.map(Math.abs));
  const color = (v) => {
    if (v == null) return '#F7F7F7';
    const a = Math.min(1, Math.abs(v) / maxAbs) * 0.85 + 0.15;
    return v >= 0 ? `rgba(46, 204, 113, ${a.toFixed(2)})` : `rgba(231, 76, 60, ${a.toFixed(2)})`;
  };
  const realHeight = m.top + m.bottom + ch * years.length;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${realHeight}" viewBox="0 0 ${width} ${realHeight}" font-family="Roboto, Arial, sans-serif" font-size="11"><rect width="${width}" height="${realHeight}" fill="#FFFFFF"/>`;
  MONTHS.forEach((mo, i) => { out += `<text x="${m.left + cw * i + cw / 2}" y="${m.top - 10}" text-anchor="middle" fill="${COLORS.axis}">${mo}</text>`; });
  years.forEach((y, r) => {
    out += `<text x="${m.left - 8}" y="${m.top + ch * r + ch / 2 + 4}" text-anchor="end" fill="${COLORS.axis}">${y}</text>`;
    for (let i = 0; i < 12; i++) {
      const v = byYear[y][i + 1];
      out += `<rect x="${m.left + cw * i}" y="${m.top + ch * r}" width="${cw}" height="${ch}" fill="${color(v)}" stroke="#FFFFFF"/>`;
      if (v != null) out += `<text x="${m.left + cw * i + cw / 2}" y="${m.top + ch * r + ch / 2 + 4}" text-anchor="middle" fill="${COLORS.text}">${(v * 100).toFixed(1)}</text>`;
    }
  });
  return out + '</svg>';
}

/** @param {Array<{label: string, value: number}>} slices */
export function pieChart(slices, { width = 560, height = 400 } = {}) {
  const items = slices.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  if (!items.length) return emptyChart(width, height, 'No holdings');
  const total = items.reduce((a, s) => a + s.value, 0);
  const cx = height / 2; const cy = height / 2; const r = height / 2 - 30;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Roboto, Arial, sans-serif" font-size="12"><rect width="${width}" height="${height}" fill="#FFFFFF"/>`;
  let angle = -Math.PI / 2;
  items.forEach((s, i) => {
    const a = (s.value / total) * 2 * Math.PI;
    const x1 = cx + r * Math.cos(angle); const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(angle + a); const y2 = cy + r * Math.sin(angle + a);
    const color = COLORS.series[i % COLORS.series.length];
    if (items.length === 1) out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
    else out += `<path d="M${cx},${cy}L${x1.toFixed(1)},${y1.toFixed(1)}A${r},${r},0,${a > Math.PI ? 1 : 0},1,${x2.toFixed(1)},${y2.toFixed(1)}Z" fill="${color}" stroke="#FFFFFF"/>`;
    const ly = 30 + i * 20;
    if (ly < height - 10) out += `<rect x="${height + 10}" y="${ly - 10}" width="12" height="12" fill="${color}"/><text x="${height + 28}" y="${ly}" fill="${COLORS.text}">${esc(s.label)} ${((s.value / total) * 100).toFixed(1)}%</text>`;
    angle += a;
  });
  return out + '</svg>';
}

export function emptyChart(width = 560, height = 400, text = 'No data') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Roboto, Arial, sans-serif" font-size="14"><rect width="${width}" height="${height}" fill="#FFFFFF"/><text x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="${COLORS.axis}">${esc(text)}</text></svg>`;
}
