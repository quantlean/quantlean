/**
 * worker_threads entry: hosts one wasm engine instance and runs one job to completion (see job.mjs for the protocol).
 * workerData: { runtimeDir, configPath, job: 'backtest'|'regression-catalog', algorithm?: { entry, className?, projectDir?, workspaceDir? } }
 */
import { parentPort, workerData } from 'node:worker_threads';
import { runJob } from './job.mjs';

await runJob(workerData, (m) => parentPort.postMessage(m), (handler) => parentPort.on('message', handler));
