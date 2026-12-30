// Developer harness: runs a C# algorithm from the LEAN repository data with the wasm engine.
// usage: node scripts/dev-backtest.mjs <AlgorithmTypeName> <outputDir> [leanRepoRoot]
import fs from 'node:fs';
import path from 'node:path';
import { bootRuntime } from '../lib/engine/boot.mjs';

const [algo = "BasicTemplateAlgorithm", out = path.join(process.env.TMPDIR ?? "/tmp", "quantlean-dev"), leanRoot = path.resolve("lean/upstream")] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const config = {
  'environment': 'backtesting',
  'algorithm-type-name': algo,
  'algorithm-language': 'CSharp',
  'algorithm-location': path.join(out, 'config'),
  'data-folder': path.join(leanRoot, 'Data') + path.sep,
  'results-destination-folder': out,
  'object-store-root': path.join(out, 'storage'),
  'debug-mode': false,
  'setup-handler': 'QuantConnect.Node.Providers.NodeSetupHandler',
  'result-handler': 'QuantConnect.Lean.Engine.Results.BacktestingResultHandler',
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
  'symbol-minute-limit': 10000, 'symbol-second-limit': 10000, 'symbol-tick-limit': 10000,
  'maximum-data-points-per-chart-series': 1000000, 'maximum-chart-series': 30,
  'show-missing-data-logs': false,
  'force-exchange-always-open': false,
};
const configPath = path.join(out, 'config');
fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

const packets = [];
const t0 = Date.now();
const { exports } = await bootRuntime(path.resolve('lean/Lean.Node/bin/Release/net10.0/browser-wasm/AppBundle'), {
  log(level, message) { if (level !== 'trace' || process.env.VERBOSE) console.log(`${level}: ${message}`); },
  onPacket(type, json) { packets.push([type, json]); if (type !== 'BacktestResult') console.log(`[${type}] ${json.slice(0, 300)}`); },
});
console.log('boot', Date.now() - t0, 'ms', exports.Ping(), exports.Version());
exports.Init(configPath, '');
const t1 = Date.now();
let status;
try { status = exports.RunBacktest(); }
catch (e) { console.error('RunBacktest failed:', e.message, '\n', e.managed_stack ?? e.stack); process.exit(1); }
console.log('status', status, 'in', Date.now() - t1, 'ms');
const final = packets.filter(p => p[0] === 'BacktestResult').map(p => JSON.parse(p[1])).filter(p => p.progress >= 1).pop();
console.log('statistics', final?.statistics);
console.log('files', fs.readdirSync(out));
