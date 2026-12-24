/**
 * `quantlean data generate`: option validation on the JS side (LEAN's RandomDataGeneratorSettings exits the process on a
 * bad value, which inside the wasm worker would only surface as a dead worker) and the engine job.
 */

export const SECURITY_TYPES = ['Equity', 'Forex', 'Cfd', 'Future', 'Crypto', 'Option'];
export const RESOLUTIONS = ['Tick', 'Second', 'Minute', 'Hour', 'Daily'];
export const DATA_DENSITIES = ['Dense', 'Sparse', 'VerySparse'];

const DATE = /^\d{8}$/;

function enumValue(value, choices, name) {
  const hit = choices.find((c) => c.toLowerCase() === String(value).toLowerCase());
  if (!hit) throw new Error(`Invalid value for '--${name}': '${value}' is not one of ${choices.join(', ')}`);
  return hit;
}

function number(value, name, { min = -Infinity, integer = false } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min) throw new Error(`Invalid value for '--${name}': '${value}' must be ${integer ? 'an integer' : 'a number'}${min > -Infinity ? ` >= ${min}` : ''}`);
  return n;
}

/**
 * lean-cli `data generate` options → the settings JSON of Exports.GenerateData (strings, as the LEAN settings parser expects)
 * @param {Record<string, any>} options
 */
export function normalizeGenerateOptions(options) {
  if (!options.start || !DATE.test(options.start)) throw new Error(`Invalid value for '--start': '${options.start ?? ''}' is not a date in yyyyMMdd format`);
  const end = options.end ?? today();
  if (!DATE.test(end)) throw new Error(`Invalid value for '--end': '${end}' is not a date in yyyyMMdd format`);
  if (Number(options.start) < 19980101) throw new Error("Invalid value for '--start': must be at least 19980101");
  if (end < options.start) throw new Error("Invalid value for '--end': must not be before --start");
  const tickers = String(options.tickers ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const securityType = enumValue(options['security-type'] ?? 'Equity', SECURITY_TYPES, 'security-type');
  const resolution = enumValue(options.resolution ?? 'Minute', RESOLUTIONS, 'resolution');
  if (securityType === 'Option' && resolution !== 'Minute') throw new Error('When using --security-type Option you must specify --resolution Minute');
  const symbolCount = tickers.length ? tickers.length : options['symbol-count'] != null ? number(options['symbol-count'], 'symbol-count', { min: 1, integer: true }) : null;
  if (symbolCount == null) throw new Error("Missing option '--symbol-count' (or --tickers)");
  const includeCoarse = options['include-coarse'] == null ? securityType === 'Equity' : parseBool(options['include-coarse'], 'include-coarse');
  const settings = {
    start: options.start,
    end,
    symbolCount: String(symbolCount),
    tickers,
    market: String(options.market ?? '').toLowerCase(),
    securityType,
    resolution,
    dataDensity: enumValue(options['data-density'] ?? 'Dense', DATA_DENSITIES, 'data-density'),
    includeCoarse: String(includeCoarse && securityType === 'Equity'),
    quoteTradeRatio: String(number(options['quote-trade-ratio'] ?? 1, 'quote-trade-ratio', { min: 0 })),
    ipoPercentage: String(number(options['ipo-percentage'] ?? 5, 'ipo-percentage', { min: 0 })),
    renamePercentage: String(number(options['rename-percentage'] ?? 30, 'rename-percentage', { min: 0 })),
    splitsPercentage: String(number(options['splits-percentage'] ?? 15, 'splits-percentage', { min: 0 })),
    dividendsPercentage: String(number(options['dividends-percentage'] ?? 60, 'dividends-percentage', { min: 0 })),
    dividendEveryQuarterPercentage: String(number(options['dividend-every-quarter-percentage'] ?? 30, 'dividend-every-quarter-percentage', { min: 0 })),
    optionPriceEngine: options['option-price-engine'] ?? 'BaroneAdesiWhaleyApproximationEngine',
    volatilityModelResolution: enumValue(options['volatility-model-resolution'] ?? 'Daily', RESOLUTIONS, 'volatility-model-resolution'),
    chainSymbolCount: String(number(options['chain-symbol-count'] ?? 10, 'chain-symbol-count', { min: 0, integer: true })),
  };
  if (options['random-seed'] != null && options['random-seed'] !== '') settings.randomSeed = String(number(options['random-seed'], 'random-seed', { min: 0, integer: true }));
  return settings;
}

export function parseBool(value, name) {
  const v = String(value).toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(v)) return true;
  if (['false', '0', 'no', 'n'].includes(v)) return false;
  throw new Error(`Invalid value for '--${name}': '${value}' is not a boolean`);
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

/** the engine worker side: runs LEAN's RandomDataGenerator into the data folder of the engine config */
export function runGenerateJob({ exports, generate }) {
  return JSON.parse(exports.GenerateData(JSON.stringify(generate)));
}
