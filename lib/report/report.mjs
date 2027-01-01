/**
 * Backtest report (lean-cli `lean report`): the same template and stylesheet as LEAN's Report Creator with the KPI table,
 * the chart placeholders, the crisis pages and the parameters page filled from a LEAN result JSON in JavaScript. Charts
 * are inline SVG (charts.mjs) instead of matplotlib PNGs.
 *
 * Inputs are the files the engine writes: `<algorithm-id>.json` of a backtest (and optionally of a live deployment).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lineChart, barChart, histogram, monthlyHeatmap, pieChart, emptyChart, dataUri, COLORS } from './charts.mjs';

const assets = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');
const DAY = 86_400_000;

/** Report/Crisis.cs */
export const CRISIS_EVENTS = [
  ['DotCom Bubble 2000', '2000-02-26', '2000-09-10'],
  ['September 11, 2001', '2001-09-05', '2001-10-10'],
  ['U.S. Housing Bubble 2003', '2003-01-01', '2003-02-20'],
  ['Global Financial Crisis 2007', '2007-10-01', '2011-12-01'],
  ['Flash Crash 2010', '2010-05-01', '2010-05-22'],
  ['Fukushima Meltdown 2011', '2011-03-01', '2011-04-22'],
  ['U.S. Credit Downgrade 2011', '2011-08-05', '2011-09-01'],
  ['ECB IR Event 2012', '2012-09-05', '2012-10-12'],
  ['European Debt Crisis 2014', '2014-10-01', '2014-10-29'],
  ['Market Sell-Off 2015', '2015-08-10', '2015-10-10'],
  ['Recovery 2010-2012', '2010-01-01', '2012-10-01'],
  ['New Normal 2014-2019', '2014-01-01', '2019-01-01'],
  ['COVID-19 Pandemic 2020', '2020-02-10', '2020-09-20'],
  ['Post-COVID Run-up 2020-2021', '2020-04-01', '2022-01-01'],
  ['Meme Season 2021', '2021-01-01', '2021-05-15'],
  ['Russia Invades Ukraine 2022-2023', '2022-02-01', '2024-01-01'],
  ['AI Boom 2022-Present', '2022-11-30', null],
].map(([name, from, to]) => ({ name, from: Date.parse(from), to: to ? Date.parse(to) : Date.now() }));

const SECURITY_TYPES = ['Base', 'Equity', 'Option', 'Commodity', 'Forex', 'Future', 'Cfd', 'Crypto', 'FutureOption', 'Index', 'IndexOption', 'CryptoFuture'];

// ---------------------------------------------------------------- result access

export function loadResult(file) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  // lean-cli result files are the packet's result object; accept a wrapped packet too
  return json.charts || json.Charts ? json : (json.results ?? json.oResults ?? json);
}

const key = (obj, name) => obj?.[name] ?? obj?.[name[0].toUpperCase() + name.slice(1)] ?? obj?.[name[0].toLowerCase() + name.slice(1)];

/** ResultsUtil.EquityPoints: [ms, value] of the "Strategy Equity"/"Equity" series (candles → close) */
export function equityPoints(result, chartName = 'Strategy Equity', seriesName = 'Equity') {
  const chart = key(result, 'charts')?.[chartName];
  const series = key(chart ?? {}, 'series')?.[seriesName];
  const values = key(series ?? {}, 'values') ?? [];
  const out = [];
  for (const v of values) {
    if (Array.isArray(v)) {
      const t = v[0] * 1000;
      const y = v.length >= 5 ? v[4] : v[1];
      if (Number.isFinite(y)) out.push([t, y]);
    } else if (v && typeof v === 'object') {
      const t = (v.x ?? v.time ?? v.Time) * 1000;
      const y = v.close ?? v.Close ?? v.y;
      if (Number.isFinite(y)) out.push([t, y]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export function seriesPoints(result, chartName, seriesName) {
  return equityPoints(result, chartName, seriesName);
}

export function chartSeriesNames(result, chartName) {
  return Object.keys(key(key(result, 'charts')?.[chartName] ?? {}, 'series') ?? {});
}

/** last value per UTC calendar day: [dayMs, value] */
export function daily(points) {
  const map = new Map();
  for (const [t, v] of points) map.set(Math.floor(t / DAY) * DAY, v);
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

export function percentChange(points) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1][1];
    out.push([points[i][0], prev ? points[i][1] / prev - 1 : 0]);
  }
  return out;
}

export function cumulativeReturns(points) {
  if (!points.length) return [];
  const base = points[0][1];
  return points.map(([t, v]) => [t, base ? v / base - 1 : 0]);
}

function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function std(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

/**
 * Rolling.Sharpe: rolling window of `months * 22` daily returns, annualized with tradingDaysPerYear, risk free 0. A window of
 * one constant return is flat and reads 0: its standard deviation is a floating point residue (1e-18 for 22 returns of 0.01),
 * which used to put 9e16 on the chart (round 113)
 */
export function rollingSharpe(dailyReturns, months, tradingDaysPerYear = 252) {
  const window = months * 22;
  const out = [];
  for (let i = window; i <= dailyReturns.length; i++) {
    const slice = dailyReturns.slice(i - window, i).map((p) => p[1]);
    const m = mean(slice);
    const sd = std(slice);
    out.push([dailyReturns[i - 1][0], sd > Math.abs(m) * 1e-9 ? (m / sd) * Math.sqrt(tradingDaysPerYear) : 0]);
  }
  return out;
}

/** Rolling.Beta: cov(strategy, benchmark) / var(benchmark) over `window` aligned daily returns */
export function rollingBeta(strategyDaily, benchmarkDaily, window) {
  const bench = new Map(benchmarkDaily);
  const aligned = strategyDaily.filter((p) => bench.has(p[0])).map((p) => [p[0], p[1], bench.get(p[0])]);
  const out = [];
  for (let i = window; i <= aligned.length; i++) {
    const s = aligned.slice(i - window, i);
    const ms = mean(s.map((x) => x[1])); const mb = mean(s.map((x) => x[2]));
    let cov = 0; let varB = 0;
    for (const x of s) { cov += (x[1] - ms) * (x[2] - mb); varB += (x[2] - mb) ** 2; }
    out.push([aligned[i - 1][0], varB ? cov / varB : 0]);
  }
  return out;
}

/** DrawdownCollection.GetUnderwater: equity / running max - 1 */
export function underwater(points) {
  let max = -Infinity;
  return points.map(([t, v]) => { max = Math.max(max, v); return [t, max ? v / max - 1 : 0]; });
}

/** the `periods` worst drawdown periods (peak → recovery) of an equity curve */
export function worstDrawdowns(points, periods = 5) {
  const uw = underwater(points);
  const out = [];
  let start = null; let trough = 0;
  for (let i = 0; i < uw.length; i++) {
    const [t, v] = uw[i];
    if (v < 0 && start == null) { start = i > 0 ? uw[i - 1][0] : t; trough = v; }
    if (start != null) {
      trough = Math.min(trough, v);
      if (v >= 0 || i === uw.length - 1) { out.push({ from: start, to: t, depth: trough }); start = null; }
    }
  }
  return out.sort((a, b) => a.depth - b.depth).slice(0, periods);
}

export function monthlyReturns(dailyPoints) {
  const byMonth = new Map(); // yyyy-m → [first, last]
  for (const [t, v] of dailyPoints) {
    const d = new Date(t);
    const k = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
    const e = byMonth.get(k);
    if (!e) byMonth.set(k, { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, first: v, last: v, prevClose: null });
    else e.last = v;
  }
  const months = [...byMonth.values()];
  const out = {};
  // return of a month = last / previous month's last - 1 (first month: last / first - 1), like a resample on month ends
  let prev = null;
  for (const m of months) {
    const base = prev ?? m.first;
    (out[m.year] ??= {})[m.month] = base ? m.last / base - 1 : 0;
    prev = m.last;
  }
  return out;
}

export function annualReturns(dailyPoints) {
  const years = new Map();
  for (const [t, v] of dailyPoints) {
    const y = new Date(t).getUTCFullYear();
    const e = years.get(y);
    if (!e) years.set(y, { first: v, last: v });
    else e.last = v;
  }
  let prev = null;
  const out = [];
  for (const [y, e] of [...years.entries()].sort((a, b) => a[0] - b[0])) {
    const base = prev ?? e.first;
    out.push({ label: String(y), value: base ? (e.last / base - 1) * 100 : 0 });
    prev = e.last;
  }
  return out;
}

// ---------------------------------------------------------------- KPIs

const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[$,%\s]/g, '')); return Number.isFinite(n) ? n : null; };
const P = (v, digits = 1) => (v == null ? '-' : `${(v * 100).toFixed(digits)}%`);
const F = (v, digits = 2) => (v == null ? '-' : Number(v).toFixed(digits));

/**
 * EstimatedCapacityReportElement: RoundToSignificantDigits(2), then ToFinancialFigures (K, M, B). The rounding comes first, as
 * upstream's does: 999 is 1000 at two significant digits and reads "1K" (the port rounded after choosing the unit, "1000")
 */
export function financialFigures(v) {
  if (v == null) return '-';
  if (v === 0) return '0';
  const scale = 10 ** (Math.floor(Math.log10(Math.abs(v))) + 1);
  const rounded = scale * (Math.round((v / scale) * 100) / 100);
  const abs = Math.abs(rounded);
  const fmt = (x) => String(Number(x.toPrecision(2)));
  if (abs >= 1e9) return `${fmt(rounded / 1e9)}B`;
  if (abs >= 1e6) return `${fmt(rounded / 1e6)}M`;
  if (abs >= 1e3) return `${fmt(rounded / 1e3)}K`;
  return fmt(rounded);
}

export function kpis(result, { tradingDaysPerYear = 252 } = {}) {
  if (!result) return { days: '-', cagr: '-', turnover: '-', drawdown: '-', recovery: '-', sharpe: '-', sortino: '-', psr: '-', ir: '-', markets: '-', tradesPerDay: '-', capacity: '-' };
  const ps = key(key(result, 'totalPerformance') ?? {}, 'portfolioStatistics') ?? {};
  const stats = key(result, 'statistics') ?? {};
  const eq = equityPoints(result);
  const days = eq.length ? Math.floor((eq[eq.length - 1][0] - eq[0][0]) / DAY) : 0;
  const years = eq.length ? (eq[eq.length - 1][0] - eq[0][0]) / DAY / 365 : 0;
  // the engine's own figure when the result carries it (the same number as "Compounding Annual Return" of the statistics);
  // the equity curve only stands in for a result without portfolio statistics
  const cagr = ps.compoundingAnnualReturn != null ? num(ps.compoundingAnnualReturn)
    : eq.length && years > 0 && eq[0][1] > 0 ? (eq[eq.length - 1][1] / eq[0][1]) ** (1 / years) - 1 : null;
  const orders = Object.values(key(result, 'orders') ?? {}).sort((a, b) => Date.parse(key(a, 'time')) - Date.parse(key(b, 'time')));
  let tradesPerDay = '-';
  if (orders.length) {
    let span = (Date.parse(key(orders[orders.length - 1], 'time')) - Date.parse(key(orders[0], 'time'))) / DAY;
    if (!span) span = 1;
    const tpd = orders.length / span;
    tradesPerDay = tpd > 9 ? tpd.toFixed(0) : tpd.toFixed(1);
  }
  const markets = [...new Set(orders.map((o) => { const st = key(o, 'securityType'); return typeof st === 'number' ? SECURITY_TYPES[st] ?? String(st) : st ?? 'Equity'; }))].join(',') || '-';
  const capacityRaw = num(stats['Estimated Strategy Capacity']);
  return {
    days: String(days),
    cagr: P(cagr),
    turnover: ps.portfolioTurnover != null ? P(num(ps.portfolioTurnover), 0) : '-',
    drawdown: ps.drawdown != null ? P(num(ps.drawdown)) : (stats.Drawdown ?? '-'),
    recovery: ps.drawdownRecovery != null ? String(ps.drawdownRecovery) : '-',
    sharpe: F(num(ps.sharpeRatio ?? stats['Sharpe Ratio'])),
    sortino: F(num(ps.sortinoRatio ?? stats['Sortino Ratio'])),
    psr: ps.probabilisticSharpeRatio != null ? P(num(ps.probabilisticSharpeRatio)) : (stats['Probabilistic Sharpe Ratio'] ?? '-'),
    ir: F(num(ps.informationRatio ?? stats['Information Ratio'])),
    markets,
    tradesPerDay,
    capacity: capacityRaw ? financialFigures(capacityRaw) : '-',
    tradingDaysPerYear,
  };
}

// ---------------------------------------------------------------- rendering

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * @param {object} o
 * @param {object} o.backtest         LEAN backtest result (parsed JSON)
 * @param {object} [o.live]           LEAN live result
 * @param {string} [o.name]
 * @param {string} [o.version]
 * @param {string} [o.description]
 * @param {string} [o.css]            CSS appended to the stylesheet
 * @param {string} [o.template]       custom template (LEAN placeholders)
 * @returns {string} HTML
 */
export function renderReport({ backtest, live = null, name = '', version = '', description = '', css = '', template } = {}) {
  const html = template ?? fs.readFileSync(path.join(assets, 'template.html'), 'utf8');
  const stylesheet = fs.readFileSync(path.join(assets, 'report.css'), 'utf8') + '\n' + (css ?? '');
  const config = key(backtest, 'algorithmConfiguration') ?? {};
  const tradingDaysPerYear = key(config, 'tradingDaysPerYear') ?? 252;

  const eq = equityPoints(backtest);
  const eqDaily = daily(eq);
  const dailyRet = percentChange(eqDaily);
  const bench = daily(equityPoints(backtest, 'Benchmark', 'Benchmark'));
  const benchRet = percentChange(bench);
  const liveEq = live ? daily(equityPoints(live)) : [];
  const liveBench = live ? daily(equityPoints(live, 'Benchmark', 'Benchmark')) : [];

  const b = kpis(backtest, { tradingDaysPerYear });
  const l = kpis(live, { tradingDaysPerYear });

  // cumulative returns: strategy and benchmark normalized at the start (live continues from the backtest's end)
  const cumSeries = [
    { name: 'Backtest', color: COLORS.backtest, points: cumulativeReturns(eqDaily).map(([t, v]) => [t, v * 100]) },
    { name: 'Benchmark', color: COLORS.benchmark, points: cumulativeReturns(bench).map(([t, v]) => [t, v * 100]) },
  ];
  if (liveEq.length) {
    const last = cumSeries[0].points.length ? cumSeries[0].points[cumSeries[0].points.length - 1][1] / 100 : 0;
    cumSeries.push({ name: 'Live', color: COLORS.live, points: cumulativeReturns(liveEq).map(([t, v]) => [t, ((1 + last) * (1 + v) - 1) * 100]) });
  }
  const plots = {
    'PLOT-CUMULATIVE-RETURNS': lineChart(cumSeries, { unit: '%' }),
    'PLOT-DAILY-RETURNS': barChart(dailyRet.map(([t, v]) => ({ label: new Date(t).toISOString().slice(0, 10), value: v * 100 })), { width: 1100, height: 400, unit: '%', labelEvery: Math.max(1, Math.ceil(dailyRet.length / 10)) }),
    'PLOT-MONTHLY-RETURNS': monthlyHeatmap(monthlyReturns(eqDaily), { width: 560, height: 400 }),
    'PLOT-ANNUAL-RETURNS': barChart(annualReturns(eqDaily), { width: 560, height: 400, unit: '%' }),
    'PLOT-RETURNS-PER-TRADE': histogram(returnsPerTrade(backtest), { width: 560, height: 400 }),
    'PLOT-ASSET-ALLOCATION': pieChart(assetAllocation(backtest), { width: 560, height: 400 }),
    'PLOT-DRAWDOWN': lineChart([{ name: 'Underwater', color: COLORS.negative, points: underwater(eqDaily).map(([t, v]) => [t, v * 100]), area: true }], { unit: '%', bands: worstDrawdowns(eqDaily).map((d) => ({ from: d.from, to: d.to, color: '#FDECEA' })) }),
    'PLOT-BETA': lineChart([
      { name: '6 mo.', color: COLORS.backtest, points: rollingBeta(dailyRet, benchRet, 132) },
      { name: '12 mo.', color: COLORS.benchmark, points: rollingBeta(dailyRet, benchRet, 252) },
    ], { unit: '' }),
    'PLOT-SHARPE': lineChart([
      { name: '6 mo.', color: COLORS.backtest, points: rollingSharpe(dailyRet, 6, tradingDaysPerYear) },
      { name: '12 mo.', color: COLORS.benchmark, points: rollingSharpe(dailyRet, 12, tradingDaysPerYear) },
    ], { unit: '' }),
    'PLOT-LEVERAGE': lineChart([{ name: 'Margin used', color: COLORS.backtest, points: marginUsed(backtest), area: true }], { unit: '%' }),
    'PLOT-EXPOSURE': lineChart(exposureSeries(backtest), { unit: '' }),
  };
  for (const [k, svg] of Object.entries(plots)) plots[k] = dataUri(svg);

  // crisis pages: events overlapping the backtest
  const crisisTemplate = html.match(/<!--crisis([\s\S]*?)crisis-->/)?.[1] ?? '';
  const crises = eqDaily.length ? CRISIS_EVENTS.filter((c) => c.from <= eqDaily[eqDaily.length - 1][0] && c.to >= eqDaily[0][0]) : [];
  const crisisHtml = crises.map((c) => {
    const inWindow = (pts) => pts.filter(([t]) => t >= c.from && t <= c.to);
    const svg = lineChart([
      { name: 'Backtest', color: COLORS.backtest, points: cumulativeReturns(inWindow(eqDaily)).map(([t, v]) => [t, v * 100]) },
      { name: 'Benchmark', color: COLORS.benchmark, points: cumulativeReturns(inWindow(bench)).map(([t, v]) => [t, v * 100]) },
    ], { width: 560, height: 400, unit: '%' });
    return crisisTemplate.replace('{{$TEXT-CRISIS-TITLE}}', esc(c.name)).replace('{{$PLOT-CRISIS-CONTENT}}', dataUri(svg));
  }).join('\n');

  // parameters page
  const parametersTemplate = html.match(/<!--parameters([\s\S]*?)parameters-->/)?.[1] ?? '';
  const parameters = Object.entries(key(config, 'parameters') ?? {});
  let parametersHtml = '';
  for (let i = 0; i < parameters.length; i += 2) {
    parametersHtml += parametersTemplate
      .replace('{{$KEY0}}', esc(parameters[i][0])).replace('{{$VALUE0}}', esc(parameters[i][1]))
      .replace('{{$KEY1}}', esc(parameters[i + 1]?.[0] ?? '')).replace('{{$VALUE1}}', esc(parameters[i + 1]?.[1] ?? ''));
  }

  const values = {
    'TEXT-STRATEGY-NAME': esc(name), 'TEXT-STRATEGY-VERSION': esc(version), 'TEXT-STRATEGY-DESCRIPTION': esc(description),
    'REPORT-STYLESHEET': stylesheet, 'LIVE-MARKER': live ? 'Live ' : '',
    'KPI-BACKTEST-DAYS': b.days, 'KPI-DAYS-LIVE': l.days, 'KPI-CAGR': b.cagr, 'KPI-LIVE-CAGR': l.cagr, 'KPI-TURNOVER': b.turnover, 'KPI-LIVE-TURNOVER': l.turnover,
    'KPI-DRAWDOWN': b.drawdown, 'KPI-LIVE-DRAWDOWN': l.drawdown, 'KPI-DRAWDOWN-RECOVERY': b.recovery, 'KPI-LIVE-DRAWDOWN-RECOVERY': l.recovery,
    'KPI-SHARPE': b.sharpe, 'KPI-LIVE-SHARPE': l.sharpe, 'KPI-SORTINO': b.sortino, 'KPI-LIVE-SORTINO': l.sortino, 'KPI-PSR': b.psr, 'KPI-LIVE-PSR': l.psr,
    'KPI-INFORMATION-RATIO': b.ir, 'KPI-LIVE-INFORMATION-RATIO': l.ir, 'KPI-TRADES-PER-DAY': b.tradesPerDay, 'KPI-LIVE-TRADES-PER-DAY': l.tradesPerDay,
    'KPI-STRATEGY-CAPACITY': b.capacity, 'KPI-MARKETS': b.markets,
    'PNG-AUTHOR-PHOTO': '',
    'HTML-CRISIS-PLOTS': crisisHtml, 'CSS-CRISIS-PAGE-STYLE': crises.length ? '' : 'display: none;',
    'PARAMETERS': parametersHtml, 'CSS-PARAMETERS-PAGE-STYLE': parameters.length ? '' : 'display: none;',
    ...plots,
  };
  let out = html.replace(/<!--crisis[\s\S]*?crisis-->/, '').replace(/<!--parameters[\s\S]*?parameters-->/, '');
  out = out.replace(/\{\{\$([A-Z0-9-]+)\}\}/g, (m, k) => (k in values ? values[k] : m));
  return out;
}

/** ReturnsPerTradeReportElement: (exit - entry) / entry per closed trade, sign by direction */
export function returnsPerTrade(result) {
  const trades = key(key(result, 'totalPerformance') ?? {}, 'closedTrades') ?? [];
  const out = [];
  for (const t of trades) {
    const entry = num(key(t, 'entryPrice')); const exit = num(key(t, 'exitPrice'));
    if (!entry) continue;
    const dir = key(t, 'direction') === 0 || key(t, 'direction') === 'Long' ? 1 : -1;
    out.push((dir * (exit - entry)) / entry);
  }
  return out;
}

/** share of traded dollar volume per symbol ("Assets Sales Volume" chart); LEAN averages holdings over time instead */
export function assetAllocation(result) {
  const chart = key(result, 'charts')?.['Assets Sales Volume'];
  const series = key(chart ?? {}, 'series') ?? {};
  const out = Object.entries(series).map(([label, s]) => ({ label, value: (key(s, 'values') ?? []).reduce((a, v) => a + (Array.isArray(v) ? Math.abs(v[1]) : 0), 0) }));
  if (out.some((s) => s.value > 0)) return out;
  // fall back to the orders' absolute values
  const byTicker = new Map();
  for (const o of Object.values(key(result, 'orders') ?? {})) {
    const ticker = key(o, 'symbol')?.value ?? String(key(o, 'symbol'));
    byTicker.set(ticker, (byTicker.get(ticker) ?? 0) + Math.abs(num(key(o, 'value')) ?? 0));
  }
  return [...byTicker.entries()].map(([label, value]) => ({ label, value }));
}

/** total margin used (%) from the "Portfolio Margin" stacked series */
export function marginUsed(result) {
  const names = chartSeriesNames(result, 'Portfolio Margin');
  const total = new Map();
  for (const n of names) for (const [t, v] of seriesPoints(result, 'Portfolio Margin', n)) total.set(t, (total.get(t) ?? 0) + v);
  return [...total.entries()].sort((a, b) => a[0] - b[0]);
}

export function exposureSeries(result) {
  const names = chartSeriesNames(result, 'Exposure');
  return names.map((n, i) => ({ name: n, color: /Short/.test(n) ? COLORS.negative : COLORS.series[i % COLORS.series.length], points: seriesPoints(result, 'Exposure', n), area: true }));
}

export { emptyChart };
