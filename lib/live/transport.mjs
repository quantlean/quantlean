/**
 * The brokerage transport (PLAN §7.1): the user's LeanBrokerage runs in its own worker thread, connected to the engine
 * thread by two MessagePorts (events/data/commands, and the SyncBridge for LEAN's blocking calls). The transport is created
 * by the parent of the engine worker when possible (the kill switch then survives an engine crash) and by the engine
 * process itself otherwise (`--debug inspector` runs the engine in a child process).
 */
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createBrokerChannel, markTransportDead, TRANSPORT_HEARTBEAT_MS } from './sync-bridge.mjs';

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
  // the last message from the thread (round 107): a heartbeat every second once it is ready, and whatever else it posts
  let lastBeat = Date.now();
  worker.on('message', (m) => {
    lastBeat = Date.now();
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
    // a kill switch that was running ends with the thread: its waiter must not sit out the whole timeout, and the job it
    // left undone is a fresh instance's
    if (killed) { onLog?.('Error', `brokerage transport: the brokerage thread ended (code ${code}) while the kill switch was running`); killed(false); }
  });
  return {
    engineEndpoint: channel.engine,
    ready,
    worker,
    /** milliseconds since the thread last posted anything (a heartbeat every second once ready) */
    silentFor: () => Date.now() - lastBeat,
    /**
     * engine lost: let the brokerage cancel/liquidate (per its killSwitch setting). The wait must outlast what the transport
     * allows itself (30 s for the connection of a fresh instance, then the cancellations), so the default is a minute
     * (`live-brokerage-kill-switch-timeout`, round 105; 15 s before, which cut a slow login short in silence); a wait that
     * runs out is said, since the thread is terminated right after it.
     * Resolves true when the thread ran it (confirmed, or given its whole wait), false when it could not: the thread is
     * gone, or (round 107) frozen, neither confirming nor turning its event loop for `frozenGraceMs` after the request,
     * so that the caller runs the kill switch with a fresh instance instead (a thread alive in a synchronous loop never
     * reads the request, and waiting the whole minute for it left the venue's orders standing in silence).
     * The grace is at least two heartbeat periods (round 109): the thread beats once a second, and a grace of one period
     * declared a healthy thread frozen whenever its beat was late by a few milliseconds (a loaded machine, the message
     * crossing the threads); two periods of silence mean a beat was skipped, which a live event loop never does
     */
    killSwitch({ timeoutMs = 60_000, frozenGraceMs = 3_000 } = {}) {
      frozenGraceMs = Math.max(frozenGraceMs, 2 * TRANSPORT_HEARTBEAT_MS);
      if (exited) {
        onLog?.('Error', 'brokerage transport: the brokerage thread is already gone, the kill switch cannot run');
        return Promise.resolve(false);
      }
      return new Promise((resolve) => {
        let probe = null;
        const settle = (ran) => { clearTimeout(timer); clearInterval(probe); killed = null; resolve(ran); };
        const timer = setTimeout(() => {
          onLog?.('Error', `brokerage transport: the kill switch did not confirm within ${Math.round(timeoutMs / 1000)} s; the thread is terminated with whatever it had done`);
          settle(true);
        }, timeoutMs);
        const askedAt = Date.now();
        probe = setInterval(() => {
          const silence = Date.now() - Math.max(lastBeat, askedAt);
          if (silence <= frozenGraceMs) return;
          onLog?.('Error', `brokerage transport: the brokerage thread has neither confirmed the kill switch nor turned its event loop for ${Math.round(silence / 1000)} s since it was asked: the thread is frozen and cannot run it`);
          settle(false);
        }, Math.min(250, frozenGraceMs));
        killed = (ran = true) => settle(ran);
        try { worker.postMessage({ t: 'killSwitch' }); } catch { settle(false); }
      });
    },
    terminate: () => { lostReported = true; return worker.terminate().then(() => {}); },
  };
}
