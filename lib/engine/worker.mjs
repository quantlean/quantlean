/**
 * worker_threads entry: hosts one wasm engine instance and runs one job to completion.
 * Messages to the parent: {type:'log', level, message} | {type:'packet', packetType, json} | {type:'done', result} | {type:'error', message, stack}
 *
 * workerData: { runtimeDir, configPath, job: 'backtest'|'regression-catalog', algorithm?: { entry, className? } }
 * When `algorithm` is given the backtest runs a JS/TS algorithm through the bridge instead of a compiled C# one.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { bootRuntime } from './boot.mjs';
import { bindJsAlgorithm } from './algorithm-loader.mjs';

const { runtimeDir, configPath, job = 'backtest', algorithm } = workerData;

try {
  const { exports, interop, bridge } = await bootRuntime(runtimeDir, {
    log: (level, message) => parentPort.postMessage({ type: 'log', level, message }),
    onPacket: (packetType, json) => parentPort.postMessage({ type: 'packet', packetType, json }),
  });
  exports.Init(configPath);
  if (process.env.QC_BRIDGE_TRACE === '1') interop.SetTrace(true);
  let result;
  if (job === 'backtest') {
    if (algorithm) await bindJsAlgorithm({ bridge, interop, entry: algorithm.entry, className: algorithm.className });
    result = JSON.parse(exports.RunBacktest());
    if (algorithm) result.liveHandles = bridge.liveHandles();
  } else if (job === 'regression-catalog') result = JSON.parse(exports.RegressionCatalog());
  else throw new Error(`unknown job ${job}`);
  parentPort.postMessage({ type: 'done', result });
} catch (e) {
  parentPort.postMessage({ type: 'error', message: e?.message ?? String(e), stack: e?.managed_stack ?? e?.stack ?? '' });
}
