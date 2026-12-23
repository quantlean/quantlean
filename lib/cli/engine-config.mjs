/**
 * Engine configuration for a CLI run: package defaults ← lean.json (top level, then its selected `environments` entry) ←
 * values owned by the CLI (paths, algorithm, parameters). The Node engine handlers can not be overridden by lean.json
 * because the single threaded wasm engine only works with them; the `environments` block is flattened so the C# Config
 * does not layer a Docker-era handler set on top.
 */
import path from 'node:path';
import { ENGINE_DEFAULTS, buildEngineConfig } from '../engine/config.mjs';
import { resolveDataFolder } from './workspace.mjs';

/** keys fixed by the Node engine (see lib/engine/config.mjs) */
export const ENGINE_OWNED_KEYS = [
  'setup-handler', 'result-handler', 'data-feed-handler', 'real-time-handler', 'transaction-handler', 'history-provider',
  'messaging-handler', 'job-queue-handler', 'api-handler', 'log-handler', 'lean-manager-type', 'data-monitor',
  'algorithm-language', 'algorithm-location', 'algorithm-type-name', 'algorithm-id', 'data-folder', 'results-destination-folder',
  'object-store-root', 'cache-location', 'environment', 'live-mode', 'parameters', 'environments',
];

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
export function backtestEngineConfig({ workspace, project, outputDir, parameters = {}, backtestName, debug = false, extra = {} }) {
  const algorithmTypeName = project.config['algorithm-type-name'] ?? project.name.replace(/[^A-Za-z0-9_]/g, '');
  const overrides = {
    ...flattenLeanConfig(workspace.config, 'backtesting'),
    'environment': 'backtesting',
    'live-mode': false,
    'debugging': debug,
    'debug-mode': debug || ENGINE_DEFAULTS['debug-mode'],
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
