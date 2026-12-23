/**
 * Runs one engine job inside the current thread/process and reports through `post` (the worker's parentPort or the
 * child process IPC): {type:'log', level, message} | {type:'packet', packetType, json} | {type:'done', result} | {type:'error', message, stack}
 * Shared by worker.mjs (worker_threads, the default) and process-host.mjs (child process, used for --debug inspector).
 */
import { bootRuntime } from './boot.mjs';
import { bindJsAlgorithm } from './algorithm-loader.mjs';

export async function runJob({ runtimeDir, configPath, job = 'backtest', algorithm }, post) {
  process.setSourceMapsEnabled(true); // Babel inline source maps → original lines in stack traces
  try {
    const { exports, interop, bridge } = await bootRuntime(runtimeDir, {
      log: (level, message) => post({ type: 'log', level, message }),
      onPacket: (packetType, json) => post({ type: 'packet', packetType, json }),
    });
    exports.Init(configPath);
    if (process.env.QC_BRIDGE_TRACE === '1') interop.SetTrace(true);
    let result;
    if (job === 'backtest') {
      if (algorithm) await bindJsAlgorithm({ bridge, interop, ...algorithm });
      result = JSON.parse(exports.RunBacktest());
      if (algorithm) result.liveHandles = bridge.liveHandles();
    } else if (job === 'regression-catalog') result = JSON.parse(exports.RegressionCatalog());
    else throw new Error(`unknown job ${job}`);
    post({ type: 'done', result });
  } catch (e) {
    post({ type: 'error', message: e?.message ?? String(e), stack: e?.managed_stack ?? e?.stack ?? '' });
  }
}
