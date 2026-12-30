/**
 * The brokerage transport (PLAN §7.1): the user's LeanBrokerage runs in its own worker thread, connected to the engine
 * thread by two MessagePorts (events/data/commands, and the SyncBridge for LEAN's blocking calls). The transport is created
 * by the parent of the engine worker when possible (the kill switch then survives an engine crash) and by the engine
 * process itself otherwise (`--debug inspector` runs the engine in a child process).
 */
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createBrokerChannel, markTransportDead } from './sync-bridge.mjs';

const transportWorkerPath = fileURLToPath(new URL('./transport-worker.mjs', import.meta.url));

/**
 * @param {object} o
 * @param {string} o.file                 brokerage module (resolved path)
 * @param {Record<string,string>} [o.settings]
 * @param {string} o.projectDir
 * @param {string} [o.workspaceDir]
 * @param {object} [o.config]             engine config (data folder etc. for the data provider half)
 * @param {(level:string, message:string)=>void} [o.onLog]
 * @returns {{ engineEndpoint: {eventPort: MessagePort, syncPort: MessagePort, sab: SharedArrayBuffer}, ready: Promise<object>, killSwitch(): Promise<void>, terminate(): Promise<void> }}
 */
export function createBrokerTransport({ file, settings = {}, projectDir, workspaceDir, config = {}, onLog, onLost }) {
  const channel = createBrokerChannel();
  const worker = new Worker(transportWorkerPath, {
    workerData: { file, settings, projectDir, workspaceDir, config, endpoint: channel.transport },
    transferList: [channel.transport.eventPort, channel.transport.syncPort],
  });
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
  let killed = null;
  let exited = false;
  worker.on('message', (m) => {
    if (m?.t === 'ready') resolveReady(m.info);
    else if (m?.t === 'fatal') rejectReady(Object.assign(new Error(m.message), { stack: m.stack }));
    else if (m?.t === 'log') onLog?.(m.level, m.message);
    else if (m?.t === 'killed') killed?.();
  });
  // the brokerage thread dies (an uncaught exception in one of its timers, a process.exit): the engine must hear about it,
  // otherwise it keeps stepping on a dead link until its own deadline
  let lostReported = false;
  const lost = (message) => {
    if (lostReported) return;
    lostReported = true;
    onLog?.('Error', `brokerage transport: ${message}`);
    onLost?.(message);
  };
  // the engine thread may be parked in a synchronous call to the dead thread: wake it with the dead marker so the call fails now
  worker.on('error', (e) => { markTransportDead(channel.engine.sab); rejectReady(e); lost(`the brokerage thread crashed: ${e?.stack ?? e?.message ?? e}`); });
  worker.on('exit', (code) => {
    exited = true;
    markTransportDead(channel.engine.sab);
    rejectReady(new Error('the brokerage transport exited'));
    lost(`the brokerage thread exited with code ${code}`);
    // a kill switch that was running ends with the thread: its waiter must not sit out the whole timeout
    if (killed) { onLog?.('Error', `brokerage transport: the brokerage thread ended (code ${code}) while the kill switch was running`); killed(); }
  });
  return {
    engineEndpoint: channel.engine,
    ready,
    worker,
    /**
     * engine lost: let the brokerage cancel/liquidate (per its killSwitch setting). The wait must outlast what the transport
     * allows itself (30 s for the connection of a fresh instance, then the cancellations), so the default is a minute
     * (`live-brokerage-kill-switch-timeout`, round 105; 15 s before, which cut a slow login short in silence); a wait that
     * runs out is said, since the thread is terminated right after it
     */
    killSwitch({ timeoutMs = 60_000 } = {}) {
      if (exited) {
        onLog?.('Error', 'brokerage transport: the brokerage thread is already gone, the kill switch cannot run');
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          killed = null;
          onLog?.('Error', `brokerage transport: the kill switch did not confirm within ${Math.round(timeoutMs / 1000)} s; the thread is terminated with whatever it had done`);
          resolve();
        }, timeoutMs);
        killed = () => { clearTimeout(timer); killed = null; resolve(); };
        try { worker.postMessage({ t: 'killSwitch' }); } catch { clearTimeout(timer); killed = null; resolve(); }
      });
    },
    terminate: () => { lostReported = true; return worker.terminate().then(() => {}); },
  };
}
