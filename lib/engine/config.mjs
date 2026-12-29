/**
 * Engine configuration (the LEAN config.json / lean-cli lean.json key space).
 * The CLI merges: defaults -> lean.json -> environment -> project config.json -> command line, then writes
 * the result next to the run output ("config" file, like lean-cli) and hands the path to the wasm engine.
 */
import path from 'node:path';

export const ENGINE_DEFAULTS = {
  'environment': 'backtesting',
  'algorithm-language': 'CSharp',
  'debug-mode': false,
  'debugging': false,
  'live-mode': false,
  // handlers (single threaded wasm variants where needed)
  'setup-handler': 'QuantConnect.Node.Providers.NodeSetupHandler',
  'result-handler': 'QuantConnect.Node.Providers.NodeBacktestingResultHandler',
  'data-feed-handler': 'QuantConnect.Lean.Engine.DataFeeds.FileSystemDataFeed',
  'real-time-handler': 'QuantConnect.Lean.Engine.RealTime.BacktestingRealTimeHandler',
  'transaction-handler': 'QuantConnect.Lean.Engine.TransactionHandlers.BacktestingTransactionHandler',
  'history-provider': 'QuantConnect.Lean.Engine.HistoricalData.SubscriptionDataReaderHistoryProvider',
  'map-file-provider': 'QuantConnect.Data.Auxiliary.LocalDiskMapFileProvider',
  'factor-file-provider': 'QuantConnect.Data.Auxiliary.LocalDiskFactorFileProvider',
  'data-provider': 'QuantConnect.Lean.Engine.DataFeeds.DefaultDataProvider',
  'object-store': 'QuantConnect.Lean.Engine.Storage.LocalObjectStore',
  'data-aggregator': 'QuantConnect.Lean.Engine.DataFeeds.AggregationManager',
  'data-channel-provider': 'DataChannelProvider',
  'data-monitor': 'QuantConnect.Data.DataMonitor',
  // limits
  'symbol-minute-limit': 10000,
  'symbol-second-limit': 10000,
  'symbol-tick-limit': 10000,
  'maximum-data-points-per-chart-series': 1000000,
  'maximum-chart-series': 30,
  'show-missing-data-logs': false,
  'force-exchange-always-open': false,
  'maximum-warmup-history-days-look-back': 5,
  'seed-lookback-period': 5,
  'seed-retry-minute-lookback-period': 1440,
  'seed-retry-hour-lookback-period': 24,
  'seed-retry-daily-lookback-period': 10,
  'ignore-unknown-asset-holdings': true,
  'transaction-log': '',
  'backtest-name': 'local',
};

/**
 * Builds the engine configuration for one backtest run.
 * @param {object} o
 * @param {string} o.dataFolder     absolute path of the LEAN data folder
 * @param {string} o.outputDir      absolute path where results (<id>.json, log.txt, ...) are written
 * @param {string} o.algorithmTypeName class name of the algorithm (algorithm-type-name / algorithm-id)
 * @param {string} [o.algorithmLocation] file the job packet points at (a file that exists; the entry point for TS)
 * @param {Record<string,string>} [o.parameters] algorithm parameters
 * @param {object} [o.overrides]    any other config keys (lean.json content, CLI flags)
 */
/**
 * Live mode on top of ENGINE_DEFAULTS: the step based handlers of Lean.Node/Live (see docs/09-live.md). The brokerage is
 * LEAN's PaperBrokerage (execution), the data comes from the JavaScript data provider through NodeDataQueueHandler.
 */
export const LIVE_ENGINE_DEFAULTS = {
  'environment': 'live-paper',
  'live-mode': true,
  'live-mode-brokerage': 'PaperBrokerage',
  'data-queue-handler': 'QuantConnect.Node.Live.NodeDataQueueHandler',
  'setup-handler': 'QuantConnect.Node.Live.NodeLiveSetupHandler',
  'result-handler': 'QuantConnect.Node.Live.NodeLiveResultHandler',
  'data-feed-handler': 'QuantConnect.Node.Live.NodeLiveDataFeed',
  'real-time-handler': 'QuantConnect.Node.Live.NodeLiveRealTimeHandler',
  'transaction-handler': 'QuantConnect.Node.Live.NodeLiveTransactionHandler',
  'data-aggregator': 'QuantConnect.Node.Live.NodeAggregationManager',
  // JS side of the loop (lib/live/driver.mjs): period of the host step in ms and whether pushed data triggers a step right away
  'live-step-interval': 250,
  'live-step-on-data': true,
};

export function buildEngineConfig({ dataFolder, outputDir, cacheDir, algorithmTypeName, algorithmLocation, parameters, overrides = {} }) {
  const config = {
    ...ENGINE_DEFAULTS,
    ...overrides,
    'algorithm-type-name': algorithmTypeName,
    'algorithm-id': overrides['algorithm-id'] ?? algorithmTypeName,
    'algorithm-location': algorithmLocation ?? path.join(outputDir, 'config'),
    'data-folder': dataFolder.endsWith(path.sep) ? dataFolder : dataFolder + path.sep,
    'results-destination-folder': outputDir,
    'object-store-root': overrides['object-store-root'] ?? path.join(outputDir, 'storage'),
    // the cached data folder (map and factor files downloaded by the data provider) and, with the LEAN patch, Globals.Cache for
    // downloaded remote files (<cache-location>/remote-files); unpinned, LEAN writes both relative to the working directory
    ...(cacheDir ? { 'cache-location': cacheDir } : {}),
  };
  if (parameters && Object.keys(parameters).length) {
    // LEAN reads "parameters" as a JSON string of a string->string map
    config['parameters'] = JSON.stringify(Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, String(v)])));
  }
  return config;
}
