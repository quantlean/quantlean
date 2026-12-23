/**
 * worker_threads entry: hosts one wasm engine instance and runs one job to completion.
 * Messages to the parent: {type:'log', level, message} | {type:'packet', packetType, json} | {type:'done', result} | {type:'error', message, stack}
 */
import { parentPort, workerData } from 'node:worker_threads';
import { bootRuntime } from './boot.mjs';

const { runtimeDir, configPath, job = 'backtest' } = workerData;

try {
  const { exports } = await bootRuntime(runtimeDir, {
    log: (level, message) => parentPort.postMessage({ type: 'log', level, message }),
    onPacket: (packetType, json) => parentPort.postMessage({ type: 'packet', packetType, json }),
  });
  exports.Init(configPath);
  let result;
  if (job === 'backtest') result = JSON.parse(exports.RunBacktest());
  else if (job === 'regression-catalog') result = JSON.parse(exports.RegressionCatalog());
  else throw new Error(`unknown job ${job}`);
  parentPort.postMessage({ type: 'done', result });
} catch (e) {
  parentPort.postMessage({ type: 'error', message: e?.message ?? String(e), stack: e?.managed_stack ?? e?.stack ?? '' });
}
