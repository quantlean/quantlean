import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { resolveRuntimeDir } from './runtime-path.mjs';

const workerPath = fileURLToPath(new URL('./worker.mjs', import.meta.url));

/**
 * Runs one engine job in a dedicated worker thread (one wasm instance per worker) and resolves with the engine summary.
 * The worker is always terminated afterwards: nothing from the run survives (timers, caches).
 *
 * @param {object} o
 * @param {object} o.config          engine configuration (see buildEngineConfig)
 * @param {string} [o.configPath]    where to write it; defaults to <results-destination-folder>/config
 * @param {string} [o.runtimeDir]
 * @param {'backtest'|'regression-catalog'} [o.job]
 * @param {{entry: string, className?: string}} [o.algorithm] JS/TS algorithm to run through the bridge (otherwise the C# algorithm-type-name)
 * @param {(level:string, message:string)=>void} [o.onLog]
 * @param {(type:string, packet:any)=>void} [o.onPacket]
 * @param {number} [o.timeoutMs]
 * @param {string[]} [o.execArgv]    node flags for the worker (e.g. --inspect-brk)
 */
export function runEngineJob({ config, configPath, runtimeDir, job = 'backtest', algorithm, onLog, onPacket, timeoutMs = 0, execArgv }) {
  runtimeDir = resolveRuntimeDir(runtimeDir);
  const outputDir = config['results-destination-folder'];
  configPath ??= path.join(outputDir, 'config');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: { runtimeDir, configPath, job, algorithm }, execArgv });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().finally(() => fn(value));
    };
    const timer = timeoutMs > 0 ? setTimeout(() => finish(reject, new Error(`engine job timed out after ${timeoutMs} ms`)), timeoutMs) : null;
    worker.on('message', (m) => {
      if (m.type === 'log') onLog?.(m.level, m.message);
      else if (m.type === 'packet') onPacket?.(m.packetType, safeParse(m.json));
      else if (m.type === 'done') finish(resolve, m.result);
      else if (m.type === 'error') finish(reject, Object.assign(new Error(m.message), { managedStack: m.stack }));
    });
    worker.on('error', (e) => finish(reject, e));
    worker.on('exit', (code) => { if (!settled) finish(reject, new Error(`engine worker exited with code ${code}`)); });
  });
}

function safeParse(json) {
  try { return JSON.parse(json); } catch { return json; }
}

/**
 * Convenience: run a backtest and return {summary, statistics, result} where result is the parsed <id>.json
 */
export async function runBacktest(options) {
  const summary = await runEngineJob({ ...options, job: 'backtest' });
  const resultPath = path.join(summary.resultsFolder, `${summary.algorithmId}.json`);
  let result = null;
  try { result = JSON.parse(fs.readFileSync(resultPath, 'utf8')); } catch {}
  return { summary, statistics: result?.statistics ?? null, result, resultPath };
}
