/**
 * LEAN's indicators driven from JavaScript without the engine: the wasm runtime booted in the test process (as `quantlean
 * research` boots it), LEAN initialized on a plain backtest configuration, the API installed as globals, and LEAN's own
 * indicator reference data (lean/upstream/Tests/TestData) streamed through the bridge. The functions are ports of
 * Tests/Indicators/TestHelper.cs and of the checks of CommonIndicatorTests.cs, so that what LEAN asserts of an indicator in C#
 * is asserted of the same indicator constructed, fed and read from JavaScript.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { bootRuntime } from '../../lib/engine/boot.mjs';
import { installGlobals } from '../../lib/bridge/globals.mjs';
import { resolveRuntimeDir } from '../../lib/engine/runtime-path.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { prepareRuntimeConfig } from '../../lib/engine/host-paths.mjs';
import { leanRoot, dataFolder, runsRoot, repoRoot } from '../regression/helpers.mjs';

export const testDataDir = path.join(leanRoot, 'Tests', 'TestData');

export const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'api-manifest.json'), 'utf8'));
const typesByFullName = new Map(manifest.types.map((t) => [t.fullName, t]));
const INDICATOR_NAMESPACE = /^QuantConnect\.Indicators(\.CandlestickPatterns)?$/;
const indicatorTypesByName = new Map(manifest.types.filter((t) => INDICATOR_NAMESPACE.test(t.ns)).map((t) => [t.name, t]));

const INDICATOR_BASE = 'QuantConnect.Indicators.IndicatorBase';
const INDICATOR_BASE_1 = 'QuantConnect.Indicators.IndicatorBase`1';

/** the base chain of a manifest type, the type itself first */
function chain(type) {
  const out = [];
  const seen = new Set();
  for (let t = type; t && !seen.has(t.fullName); t = t.base ? typesByFullName.get(t.base.n) : null) { seen.add(t.fullName); out.push(t); }
  return out;
}

/** a manifest type by its full name (`QuantConnect.Indicators.MovingAverageType`) */
export function manifestType(fullName) {
  return typesByFullName.get(fullName);
}

/** the methods a type declares or inherits, by the manifest */
export function methodsOf(type) {
  return chain(type).flatMap((t) => t.methods ?? []);
}

/** true for a manifest type that descends from IndicatorBase */
export function isIndicatorType(type) {
  return chain(type).some((t) => t.base?.n === INDICATOR_BASE);
}

/** the manifest type of an indicator by its short name (QuantConnect.Indicators and .CandlestickPatterns) */
export function indicatorType(name) {
  return indicatorTypesByName.get(name);
}

/**
 * What the indicator takes: 'point' for IndicatorBase<IndicatorDataPoint>, 'bar' for a bar (TradeBar, IBaseDataBar, BaseData,
 * IBaseData: a TradeBar satisfies them all), null for a type that is not an indicator. Mirrors InputType() of LEAN's
 * IndicatorResetContractTests: the first generic argument of IndicatorBase<T>, carried through the generic bases
 * (WindowIndicator<T>, DualSymbolIndicator<T>, MultiSymbolIndicator<T>) that pass their own parameter on.
 */
export function inputKind(type) {
  let argument = null;
  for (const t of chain(type)) {
    const base = t.base;
    if (!base) break;
    const a = base.a?.[0];
    if (a?.n) argument = a.n;
    if (base.n === INDICATOR_BASE_1) return argument?.endsWith('.IndicatorDataPoint') ? 'point' : argument ? 'bar' : null;
  }
  return null;
}

/** every concrete, publicly constructible indicator type of the manifest, candlestick patterns included, by name */
export function concreteIndicatorTypes() {
  return manifest.types
    .filter((t) => INDICATOR_NAMESPACE.test(t.ns) && t.kind === 'class' && !t.abstract && !t.fullName.includes('`') && isIndicatorType(t) && (t.ctors ?? []).some((c) => !c.protected))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** the properties of a type (and its bases) whose declared type is an indicator: the sub-indicators a reset must reach */
export function indicatorProperties(type) {
  const props = [];
  for (const t of chain(type)) {
    for (const p of t.props ?? []) {
      const declared = typesByFullName.get(p.type?.n);
      if (declared && (declared.fullName === INDICATOR_BASE || isIndicatorType(declared))) props.push(p.name);
    }
  }
  return [...new Set(props)];
}

let booted = null;
/**
 * The runtime, booted once per test process: `L` holds every global of the LEAN API (`L.SimpleMovingAverage`, `L.TradeBar`,
 * `L.QCSymbol`, `L.Lean`), `bridge` the JS side of the bridge (`bridge.collect({ force: true })` between tests releases the
 * handles of dropped proxies), `logs` what LEAN logged (an error line for a forward-only update, for instance).
 */
export function lean() {
  return (booted ??= boot());
}

async function boot() {
  const outputDir = path.join(runsRoot, 'indicators');
  fs.mkdirSync(outputDir, { recursive: true });
  const configPath = path.join(outputDir, 'config');
  fs.writeFileSync(configPath, JSON.stringify(buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: 'Indicators' }), null, 2));
  const logs = [];
  const { exports, bridge, Module } = await bootRuntime(resolveRuntimeDir(), { log: (level, message) => logs.push(`${level}: ${message}`), onPacket() {} });
  // Config, Globals.DataFolder and the composer: Symbol.Create reaches the map files of the data folder as it does in an algorithm
  exports.Init(...prepareRuntimeConfig(fs, Module, configPath));
  const L = {};
  installGlobals(bridge, { target: L });
  // Symbol.Create(ticker, Equity, market) resolves the first ticker and date through the map file provider of the composer, which
  // the engine registers when it starts: outside the engine it is registered here, before SecurityIdentifier's lazy lookup runs
  const mapFileProvider = new L.LocalDiskMapFileProvider();
  mapFileProvider.initialize(new L.DefaultDataProvider());
  L.Composer.instance.addPart(L.IMapFileProvider, mapFileProvider);
  const symbols = new Map();
  /** Symbols.SPY of the LEAN tests: Symbol.Create(ticker, SecurityType.Equity, Market.USA), one instance per ticker */
  const equity = (ticker) => {
    let s = symbols.get(ticker);
    if (!s) symbols.set(ticker, (s = L.QCSymbol.create(ticker, L.SecurityType.Equity, L.Market.USA)));
    return s;
  };
  return { L, bridge, logs, equity };
}

/** DateTime.MinValue as the bridge hands it over */
export function isMinValue(date) {
  return date instanceof Date && date.getUTCFullYear() === 1;
}

/** new DateTime(y, m, d, h, mi, s) of LEAN (a wall clock time): a Date whose UTC fields are those numbers */
export function dateTime(year, month, day, hour = 0, minute = 0, second = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}

export function addSeconds(date, seconds) {
  return new Date(date.getTime() + seconds * 1000);
}

const csvCache = new Map();
/**
 * Port of TestHelper.GetCsvFileStream: the header and every value trimmed, keys case-insensitive (lower case here). A
 * byte order mark (spy_logr14.txt) and quotes around a value (spy_rvi.txt) are removed.
 */
export function readTestData(file) {
  let rows = csvCache.get(file);
  if (rows) return rows;
  const text = fs.readFileSync(path.join(testDataDir, file), 'utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  rows = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const values = line.split(',');
    const row = {};
    header.forEach((h, i) => { row[h] = (values[i] ?? '').trim().replace(/^"|"$/g, ''); });
    rows.push(row);
  }
  csvCache.set(file, rows);
  return rows;
}

/**
 * The time of a row: Time.ParseDate of the `date` (or `time`) column, as TestHelper reads it. A unix timestamp in seconds
 * (spy_dema.txt, spy_ema.csv, ...) is taken as such: LEAN's ParseDate gives up on it and answers DateTime.Now, which keeps the
 * series monotonic and the values the same; the test data is what matters
 */
export function rowTime(L, row) {
  const raw = row.date ?? row.time ?? '';
  if (/^\d{9,10}$/.test(raw)) return new Date(Number(raw) * 1000);
  return L.Time.parseDate(raw);
}

/**
 * Port of TestHelper.GetTradeBar: a TradeBar per row with the symbol of the `symbol`/`ticker` column (an equity of Market.USA,
 * the same instance for the same ticker) or Symbol.Empty, open/high/low/close, the volume where the file has one (the C# test
 * parses it as a long, so "1.062926E+08" is 106292600) and the default period of a minute.
 */
export function tradeBars(lean, file, symbolOf = lean.equity) {
  const { L } = lean;
  const rows = readTestData(file);
  const out = [];
  for (const row of rows) {
    const ticker = row.symbol ?? row.ticker;
    const symbol = ticker ? symbolOf(ticker) : L.QCSymbol.empty;
    const volume = row.volume === undefined || row.volume === '' ? 0 : Math.trunc(Number(row.volume));
    out.push({ row, time: rowTime(L, row), bar: new L.TradeBar(rowTime(L, row), symbol, Number(row.open), Number(row.high), Number(row.low), Number(row.close), volume) });
  }
  return out;
}

/** the rows of a file with their times, for indicators fed with (time, close) */
export function points(lean, file) {
  const { L } = lean;
  return readTestData(file).map((row) => ({ row, time: rowTime(L, row), close: Number(row.close) }));
}

/**
 * Port of TestHelper.TestIndicator: feeds every row of the file (the bar for a bar indicator, the time and the close for a point
 * indicator), and for every row where the indicator is ready and the column has a value compares the reading with the column.
 * Returns the count compared and the largest absolute error; throws with the first failures when a reading is off.
 *
 * @param {object} options
 * @param {string} [options.select]  a sub-indicator (`upperBand`) or a numeric property (`POCVolume`) to read instead of the value
 * @param {number} [options.tolerance] the absolute tolerance (1e-3, as Assert.AreEqual(expected, actual, 1e-3) of the default
 *   Assertion); the default Assertion also bounds the relative error by 1 (100%), a custom one (an explicit tolerance, a
 *   sub-indicator column, a format) does not
 * @param {number} [options.scale]  a factor on the reading (RateOfChange is compared times 100 with a percent column)
 * @param {'sqrt'} [options.transform] a function on the expected value (StandardDeviation against a variance column)
 * @param {boolean} [options.readyGate] skip rows until the selected sub-indicator is ready (TrueStrengthIndex.Signal)
 * @param {'e2'} [options.format] compare the values formatted as "0.##E-00" (OnBalanceVolume: three significant digits)
 */
export function compareWithColumn(indicator, feed, column, options = {}) {
  const { select, scale = 1, transform, readyGate = false, format } = options;
  const tolerance = options.tolerance ?? 1e-3;
  const relative = options.tolerance === undefined && !select && !format;
  const key = column.toLowerCase();
  if (feed.length && !(key in feed[0].row)) throw new Error(`no column "${column}" in the test data (columns: ${Object.keys(feed[0].row).join(', ')})`);
  let compared = 0;
  let maxError = 0;
  const failures = [];
  for (const { row, time, close, bar } of feed) {
    if (bar) indicator.update(bar); else indicator.update(time, close);
    if (!indicator.isReady) continue;
    const cell = row[key];
    if (cell === '' || cell === 'NaN') continue;
    let expected = Number(cell);
    if (transform === 'sqrt') expected = Math.sqrt(expected);
    const target = select ? indicator[select] : indicator;
    if (target === undefined) throw new Error(`${select} is not a member of the indicator`);
    if (readyGate && !target.isReady) continue;
    const actual = (typeof target === 'number' ? target : target.current.value) * scale;
    compared++;
    const error = Math.abs(actual - expected);
    if (error > maxError) maxError = error;
    let ok;
    if (format === 'e2') ok = formatE2(actual) === formatE2(expected) || error <= 5e-3 * Math.abs(expected);
    else ok = error <= tolerance && (!relative || expected === 0 || error / Math.abs(expected) <= 1);
    if (!ok && failures.length < 5) failures.push(`${time.toISOString()} expected ${expected} got ${actual}${select ? ` (${select})` : ''}`);
  }
  if (failures.length) throw new Error(`${failures.length < 5 ? failures.length : 'more than 5'} readings off (tolerance ${format ?? tolerance}, ${compared} compared, max error ${maxError}):\n${failures.join('\n')}`);
  return { compared, maxError };
}

/** .NET's "0.##E-00": a mantissa with up to two decimals and a two digit exponent */
function formatE2(value) {
  return Number(value).toExponential(2).replace(/\.?0+e/, 'e');
}

/**
 * Port of TestHelper.AssertIndicatorIsInDefaultState: value 0, time DateTime.MinValue, no samples, not ready, and the same of
 * every sub-indicator the type declares as a property (the manifest stands in for reflection), constant indicators excepted.
 */
export function expectDefaultState(indicator, typeName, where = typeName, seen = new Set()) {
  const type = indicatorType(typeName) ?? indicatorType(indicator.constructor.name);
  expect(indicator.current.value, `${where}: Current.Value`).toBe(0);
  expect(isMinValue(indicator.current.time), `${where}: Current.Time is ${indicator.current.time?.toISOString?.()}, not DateTime.MinValue`).toBe(true);
  expect(indicator.samples, `${where}: Samples`).toBe(0);
  expect(indicator.isReady, `${where}: IsReady`).toBe(false);
  if (!type) return;
  for (const name of indicatorProperties(type)) {
    const sub = indicator[name];
    if (sub == null || typeof sub !== 'object') continue;
    const subType = sub.constructor?.name ?? '';
    if (/^ConstantIndicator/.test(subType)) continue;
    const id = `${where}.${name}`;
    if (seen.has(sub)) continue;
    seen.add(sub);
    expectDefaultState(sub, subType, id, seen);
  }
}

/** CommonIndicatorTests.GetInput: a point or a daily bar of the day `days` after `start` (open 100+d, high 105+d, low 95+d, close 100+d, volume 100) */
export function syntheticInput(L, kind, symbol, start, days, price = 100 + days) {
  const time = addDays(start, days);
  if (kind === 'point') return new L.IndicatorDataPoint(symbol, time, price);
  return new L.TradeBar(time, symbol, price, price + 5, price - 5, price, 100, L.Time.oneDay);
}
