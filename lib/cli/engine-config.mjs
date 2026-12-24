/**
 * Engine configuration for a CLI run: package defaults ← lean.json (top level, then its selected `environments` entry) ←
 * values owned by the CLI (paths, algorithm, parameters). The Node engine handlers can not be overridden by lean.json
 * because the single threaded wasm engine only works with them; the `environments` block is flattened so the C# Config
 * does not layer a Docker-era handler set on top.
 */
import path from 'node:path';
import { ENGINE_DEFAULTS, LIVE_ENGINE_DEFAULTS, buildEngineConfig } from '../engine/config.mjs';
import { resolveDataFolder } from './workspace.mjs';

/** keys fixed by the Node engine (see lib/engine/config.mjs) */
export const ENGINE_OWNED_KEYS = [
  'setup-handler', 'result-handler', 'data-feed-handler', 'real-time-handler', 'transaction-handler', 'history-provider',
  'messaging-handler', 'job-queue-handler', 'api-handler', 'log-handler', 'lean-manager-type', 'data-monitor',
  'algorithm-language', 'algorithm-location', 'algorithm-type-name', 'algorithm-id', 'data-folder', 'results-destination-folder',
  'object-store-root', 'cache-location', 'environment', 'live-mode', 'parameters', 'environments', 'data-aggregator', 'data-queue-handler',
];

/** lean-cli brokerage names → LEAN brokerage type names (phase 7: paper trading only; JS brokerages come with phase 8) */
export const LIVE_BROKERAGES = {
  'Paper Trading': 'PaperBrokerage',
  'PaperBrokerage': 'PaperBrokerage',
};

export function flattenLeanConfig(leanConfig, environment) {
  const flat = {};
  for (const [k, v] of Object.entries(leanConfig)) if (k !== 'environments' && !ENGINE_OWNED_KEYS.includes(k)) flat[k] = v;
  const env = leanConfig.environments?.[environment];
  if (env && typeof env === 'object') for (const [k, v] of Object.entries(env)) if (!ENGINE_OWNED_KEYS.includes(k)) flat[k] = v;
  return flat;
}

/**
 * @param {object} o
 * @param {{dir: string, config: object}} o.workspace
 * @param {{dir: string, entry: string, name: string, config: object}} o.project
 * @param {string} o.outputDir
 * @param {Record<string, string|number>} [o.parameters]
 * @param {string} [o.backtestName]
 * @param {boolean} [o.debug]
 * @param {Record<string, any>} [o.extra] extra engine keys set by the command
 */
export function backtestEngineConfig({ workspace, project, outputDir, parameters = {}, backtestName, debug = false, stepLog = false, extra = {} }) {
  const algorithmTypeName = project.config['algorithm-type-name'] ?? project.name.replace(/[^A-Za-z0-9_]/g, '');
  const overrides = {
    ...flattenLeanConfig(workspace.config, 'backtesting'),
    'environment': 'backtesting',
    'live-mode': false,
    'debugging': debug,
    'debug-mode': debug || ENGINE_DEFAULTS['debug-mode'],
    'step-log': !!stepLog,
    ...(backtestName ? { 'backtest-name': backtestName } : {}),
    ...extra,
  };
  return buildEngineConfig({
    dataFolder: resolveDataFolder(workspace),
    outputDir,
    cacheDir: path.join(workspace.dir, 'storage', 'cache'),
    algorithmTypeName,
    parameters,
    overrides: { ...overrides, 'object-store-root': path.join(workspace.dir, 'storage') },
  });
}

/**
 * @param {object} o
 * @param {{dir: string, config: object}} o.workspace
 * @param {{dir: string, entry: string, name: string, config: object}} o.project
 * @param {string} o.outputDir
 * @param {string} [o.environment]     lean.json environments entry (default live-paper)
 * @param {string} [o.brokerage]       lean-cli brokerage name (default "Paper Trading")
 * @param {Record<string, string|number>} [o.parameters]
 * @param {string} [o.liveCashBalance] "USD:100000,EUR:1000" → live-cash-balance JSON
 * @param {string} [o.liveHoldings]    "SPY:10:300,..." → live-holdings JSON
 * @param {boolean} [o.debug]
 * @param {boolean} [o.stepLog]       `--verbose`: a trace line per step-log-interval with the live steps (LiveDriver.logStep)
 * @param {boolean} [o.testnet]       the JS brokerage runs against the testnet of its venue (settings.testnet)
 * @param {Record<string, any>} [o.extra]
 */
export function liveEngineConfig({ workspace, project, outputDir, environment = 'live-paper', brokerage = 'Paper Trading', parameters = {}, liveCashBalance, liveHoldings, debug = false, stepLog = false, testnet = false, extra = {} }) {
  // brokerage: a known name (paper) or the description of a JS brokerage module ({file, info})
  const jsBrokerage = brokerage && typeof brokerage === 'object' ? brokerage : null;
  const brokerageType = jsBrokerage ? 'JsBrokerage' : LIVE_BROKERAGES[brokerage];
  if (!brokerageType) throw new Error(`Unknown brokerage '${brokerage}'. Available: ${Object.keys(LIVE_BROKERAGES).filter((k) => k !== 'PaperBrokerage').join(', ')}, or a brokerage module (modules/<name>.brokerage.ts)`);
  const jsOverrides = jsBrokerage ? {
    'js-brokerage': jsBrokerage.file,
    'js-brokerage-name': jsBrokerage.info?.brokerageName ?? path.basename(jsBrokerage.file),
    'js-brokerage-model': jsBrokerage.info?.brokerageModel ?? 'Default',
    'js-brokerage-account-type': jsBrokerage.info?.accountType ?? 'Margin',
    'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler',
    ...(jsBrokerage.info?.providesHistory ? { 'history-provider': ['BrokerageHistoryProvider', 'QuantConnect.Lean.Engine.HistoricalData.SubscriptionDataReaderHistoryProvider'] } : {}),
  } : {};
  const algorithmTypeName = project.config['algorithm-type-name'] ?? project.name.replace(/[^A-Za-z0-9_]/g, '');
  const overrides = {
    ...flattenLeanConfig(workspace.config, environment),
    ...LIVE_ENGINE_DEFAULTS,
    'environment': environment,
    'live-mode-brokerage': brokerageType,
    ...jsOverrides,
    'debugging': debug,
    'debug-mode': debug || ENGINE_DEFAULTS['debug-mode'],
    'step-log': !!stepLog,
    'brokerage-testnet': !!testnet,
    ...(liveCashBalance ? { 'live-cash-balance': JSON.stringify(parseCashBalance(liveCashBalance)) } : {}),
    ...(liveHoldings ? { 'live-holdings': JSON.stringify(parseHoldings(liveHoldings)) } : {}),
    ...extra,
  };
  return buildEngineConfig({
    dataFolder: resolveDataFolder(workspace),
    outputDir,
    cacheDir: path.join(workspace.dir, 'storage', 'cache'),
    algorithmTypeName,
    parameters,
    overrides: { ...overrides, 'object-store-root': path.join(workspace.dir, 'storage') },
  });
}

/** lean-cli --live-cash-balance "USD:100,EUR:200" → [{currency, amount}] (PaperBrokerage reads live-cash-balance as a JSON list of CashAmount) */
export function parseCashBalance(text) {
  return String(text).split(',').map((s) => s.trim()).filter(Boolean).map((pair) => {
    const [currency, amount] = pair.split(':');
    if (!currency || amount === undefined || Number.isNaN(Number(amount))) throw new Error(`Invalid --live-cash-balance entry '${pair}', expected CURRENCY:AMOUNT`);
    return { currency: currency.trim(), amount: Number(amount) };
  });
}

/** lean-cli --live-holdings "SPY:10:300,AAPL:5:150" → [{Symbol:{Value,ID}, Quantity, AveragePrice}] (PaperBrokerage reads live-holdings as a JSON list of Holding) */
export function parseHoldings(text) {
  return String(text).split(',').map((s) => s.trim()).filter(Boolean).map((triple) => {
    const [symbol, quantity, averagePrice] = triple.split(':');
    if (!symbol || Number.isNaN(Number(quantity)) || Number.isNaN(Number(averagePrice))) throw new Error(`Invalid --live-holdings entry '${triple}', expected SYMBOL:QUANTITY:AVERAGE_PRICE`);
    return { Symbol: { Value: symbol.trim(), ID: `${symbol.trim()} 2T` }, Quantity: Number(quantity), AveragePrice: Number(averagePrice) };
  });
}

/** project config.json parameters (string map) + repeated --parameter NAME VALUE */
export function mergeParameters(projectParameters = {}, cliPairs = []) {
  const out = {};
  for (const [k, v] of Object.entries(projectParameters)) out[k] = String(v);
  for (const pair of cliPairs) {
    const [k, v] = Array.isArray(pair) ? pair : String(pair).split('=');
    out[k] = String(v);
  }
  return out;
}
