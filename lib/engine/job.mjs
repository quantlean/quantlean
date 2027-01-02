/**
 * Runs one engine job inside the current thread/process and reports through `post` (the worker's parentPort or the
 * child process IPC): {type:'log', level, message} | {type:'packet', packetType, json} | {type:'done', result} | {type:'error', message, stack}
 * Shared by worker.mjs (worker_threads, the default) and process-host.mjs (child process, used for --debug inspector).
 */
import fs from 'node:fs';
import path from 'node:path';
import { bootRuntime } from './boot.mjs';
import { downloadSync } from './download.mjs';
import { httpRequestForHost } from './sync-http.mjs';
import { bindJsAlgorithm } from './algorithm-loader.mjs';
import { LiveDriver } from '../live/driver.mjs';
import { BrokerAdapter } from '../live/broker-adapter.mjs';
import { createBrokerTransport } from '../live/transport.mjs';
import { runGenerateJob } from '../data/generate.mjs';
import { runDownloadJob } from '../data/download.mjs';
import { runImportJob } from '../data/import.mjs';
import { prepareRuntimeConfig, fromRuntimePath } from './host-paths.mjs';

/**
 * @param {object} jobData
 * @param {string} jobData.runtimeDir
 * @param {string} jobData.configPath
 * @param {'backtest'|'regression-catalog'|'live'|'generate'|'download'|'import'} [jobData.job]
 * @param {object} [jobData.generate]  generate job: RandomDataGenerator settings (lib/data/generate.mjs)
 * @param {object} [jobData.download]  download job: provider module and request (lib/data/download.mjs)
 * @param {object} [jobData.import]    import job: dataset files and column options (lib/data/import.mjs)
 * @param {{entry: string, className?: string, projectDir?: string, workspaceDir?: string}} [jobData.algorithm]
 * @param {{dataProvider?: string, brokerage?: {file: string, settings?: object, endpoint?: object}}} [jobData.live]  live job: the data provider
 *        module (path or modules/<name>.data.ts) and/or the JavaScript brokerage (module file + settings; `endpoint` when the
 *        parent already created the transport thread)
 * @param {(m: object) => void} post            messages to the parent
 * @param {(handler: (m: object) => void) => void} [receive] messages from the parent ({type:'stop'} | {type:'command', json})
 */
/**
 * `--verbose` (config step-log): a trace line per step-log-interval ms summarizing the bridge sweeps since the last one
 * (engine steps, gc runs, handles released, time spent), and a final one — so a long backtest shows the bridge is alive
 * and the proxies are being released.
 */
function sweepLogger(configPath, log, bridge) {
  let config = {};
  try { config = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
  if (!(config['step-log'] === true || config['step-log'] === 'true')) return null;
  const interval = Math.max(100, Number(config['step-log-interval'] ?? 1000));
  const startedAt = Date.now();
  let since = startedAt, steps = 0, sweeps = 0, released = 0, ms = 0, last = null;
  return (stats, state, final = false) => {
    steps++;
    if (stats) { sweeps++; released += stats.released; ms += stats.ms; last = stats; }
    const now = Date.now();
    if (now - since < interval && !final) return;
    const sl = state?.slices ?? '?';
    log('Trace', `bridge sweep${final ? ' (final)' : ''}: ${steps} engine step(s), ${sweeps} gc run(s) released ${released} handle(s) in ${ms.toFixed(0)} ms; proxies created ${bridge.createdProxies()}, live ${bridge.liveProxies()}; slices ${sl}, elapsed ${((now - startedAt) / 1000).toFixed(1)} s${last && !last.gc ? ' (gc unavailable: --expose-gc could not be enabled)' : ''}`);
    since = now; steps = 0; sweeps = 0; released = 0; ms = 0;
  };
}

export async function runJob({ runtimeDir, configPath, job = 'backtest', algorithm, live, generate, download, import: importJob }, post, receive) {
  process.setSourceMapsEnabled(true); // Babel inline source maps → original lines in stack traces
  let driver = null;
  let adapter = null;
  let ownTransport = null;
  // the host's watchdog (lib/engine/backtest.mjs): a heartbeat while this thread's event loop turns, and a note of what a
  // synchronous call parks the thread on (the sync bridge and the sync HTTP client report through these hooks); a thread that
  // is blocked or spinning sends nothing, which is what the watchdog looks for
  const heartbeat = setInterval(() => post({ type: 'heartbeat' }), 1000);
  heartbeat.unref?.();
  // the hooks nest (a brokerage call inside the first step): the end of the inner call restores the outer label instead of
  // declaring the thread unblocked while it is still inside the outer one (round 105)
  const blockingStack = [];
  // the first hook is the first step of the algorithm (BacktestStart, LiveStart): the host's watchdog arms there, since the
  // boot of the runtime and LEAN's initialization before it are not a loop iteration (round 105; `maximum-runtime` bounds them)
  let algorithmStarted = false;
  globalThis.__quantleanEngineBlocking = {
    begin: (what) => {
      if (!algorithmStarted) { algorithmStarted = true; post({ type: 'algorithm-start' }); }
      const frame = { what, since: Date.now() };
      blockingStack.push(frame);
      post({ type: 'blocking', what: frame.what, since: frame.since });
    },
    end: () => {
      blockingStack.pop();
      const outer = blockingStack[blockingStack.length - 1];
      post(outer ? { type: 'blocking', what: outer.what, since: outer.since } : { type: 'unblocked' });
    },
  };
  try {
    const log = (level, message) => post({ type: 'log', level, message });
    // `http-timeout-ms` of the engine config: how long a synchronous request of the engine (download(), a RemoteFile or Rest
    // source, HttpClient) may block the step before it fails; 120 s unless configured
    const httpTimeoutMs = readHttpTimeout(configPath);
    const { exports, interop, bridge, Module } = await bootRuntime(runtimeDir, {
      log,
      download: (url, headersJson, userName, password) => downloadSync(url, headersJson, userName, password, { log, timeoutMs: httpTimeoutMs }),
      httpRequest: (method, url, headersJson, body) => httpRequestForHost(method, url, headersJson, body, { timeoutMs: httpTimeoutMs }),
      onPacket: (packetType, json) => {
        // the result handler's sign of life from inside a step, once a second as time slices complete (HostHeartbeat in
        // Lean.Node): the watchdog counts it like the heartbeat the timer below posts between steps (round 105)
        if (packetType === 'HostHeartbeat') { post({ type: 'heartbeat' }); return; }
        if (driver) driver.onPacket(packetType, json); else post({ type: 'packet', packetType, json });
      },
      dataSubscribe: (json) => driver?.onSubscribe(JSON.parse(json)),
      dataUnsubscribe: (json) => driver?.onUnsubscribe(JSON.parse(json)),
      brokerInvoke: (method, json) => {
        if (!adapter) throw new Error('no JavaScript brokerage is attached to this live job');
        return adapter.invoke(method, json);
      },
    });
    // on Windows the Unix-flavoured runtime gets a POSIX view of the file system and the config with its paths translated
    // (host-paths.mjs); the file on disk keeps the host spelling
    exports.Init(...prepareRuntimeConfig(fs, Module, configPath));
    // the runtime is booted and LEAN initialized, both synchronous stretches of the engine's own: a beat here so that the
    // loading window of the host's watchdog (algorithm-creation-timeout) measures what follows, the strategy's modules (round 109)
    post({ type: 'heartbeat' });
    if (process.env.QC_BRIDGE_TRACE === '1') interop.SetTrace(true);
    if (process.env.QC_BRIDGE_STRICT === '1') interop.SetStrict(true);
    let result;
    if (job === 'backtest') {
      if (algorithm) await bindJsAlgorithm({ bridge, interop, ...algorithm, log });
      // step by step: every step is its own JavaScript job, so between steps V8 drops the proxies it kept alive during the
      // step and collect() releases their managed handles (lib/bridge/index.mjs). The pause comes from NodeBacktestSynchronizer.
      const sweepLog = algorithm ? sweepLogger(configPath, log, bridge) : null;
      // the first call runs initialize() and the warm-up in one go: the watchdog names it instead of "a step of the algorithm"
      const blockingHooks = globalThis.__quantleanEngineBlocking;
      blockingHooks?.begin("the first step of the algorithm (BacktestStart: initialize(), the warm-up and the first slices of data; a long history request here needs a higher algorithm-manager-time-loop-maximum)");
      let state;
      try { state = JSON.parse(exports.BacktestStart()); } finally { blockingHooks?.end(); }
      state = await runBacktestLoop({ exports, bridge, sweepLog, state, deferredTimeoutMs: readPositive(configPath, 'backtest-deferred-timeout-ms', 60_000) });
      if (state.error && !state.hasRuntimeError) throw new Error(state.error);
      // the engine reports its paths in the runtime spelling ('/C:/x' on Windows); JavaScript reads the files
      if (typeof state.resultsFolder === 'string') state.resultsFolder = fromRuntimePath(state.resultsFolder);
      result = state;
      if (algorithm) {
        const swept = bridge.collect({ force: true });
        if (sweepLog) sweepLog(swept, state, true);
        result.liveHandles = bridge.liveHandles();
        result.createdProxies = bridge.createdProxies();
      }
    } else if (job === 'regression-catalog') result = JSON.parse(exports.RegressionCatalog());
    else if (job === 'live') {
      if (!algorithm) throw new Error('a live job needs a JS/TS algorithm');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const outputDir = config['results-destination-folder'] ?? path.dirname(configPath);
      driver = new LiveDriver({
        exports, bridge, config, outputDir, log,
        onPacket: (packetType, json) => post({ type: 'packet', packetType, json }),
      });
      const { loader } = await bindJsAlgorithm({ bridge, interop, ...algorithm, log });
      const projectDir = algorithm.projectDir ?? path.dirname(path.resolve(algorithm.entry));
      // the parent is listened to before the brokerage is awaited: a stop or a lost transport must be heard while waiting
      receive?.((m) => {
        if (m?.type === 'stop') driver.requestStop(m.reason ?? 'parent');
        else if (m?.type === 'command') driver.enqueueCommand(m.json);
        else if (m?.type === 'brokerage-lost') adapter?.lost(m.message);
      });
      if (live?.brokerage?.file) {
        let endpoint = live.brokerage.endpoint;
        if (!endpoint) {
          // no parent thread shares memory with this process: host the transport here
          ownTransport = createBrokerTransport({ onLost: (message) => adapter?.lost(message), file: live.brokerage.file, settings: live.brokerage.settings, projectDir, workspaceDir: algorithm.workspaceDir, config, onLog: log });
          endpoint = ownTransport.engineEndpoint;
        }
        adapter = new BrokerAdapter({
          endpoint,
          syncTimeoutMs: positive(config['live-brokerage-sync-timeout'], 60_000),
          historyTimeoutMs: positive(config['live-brokerage-history-timeout'], 5 * 60_000),
          orderTimeoutMs: positive(config['live-brokerage-order-timeout'], 10_000),
          // a transport thread alive but frozen (a synchronous loop inside the brokerage) is told by its silence (round 107)
          transportTimeoutMs: positive(config['live-brokerage-transport-timeout'], 60_000),
        });
        // the engine's connect() is the point from which the account is the deployment's responsibility: the host runs the
        // kill switch for a job lost after it, never for one lost before (round 105)
        adapter.onConnected = () => post({ type: 'brokerage-connected' });
        // a brokerage whose initialize() never settles would otherwise hold the deployment silently; the transport's own
        // failures reject `ready` with their message
        const readyTimeoutMs = positive(config['live-brokerage-ready-timeout'], 60_000);
        let readyTimer;
        await Promise.race([
          adapter.ready,
          new Promise((_, reject) => { readyTimer = setTimeout(() => reject(new Error(`the brokerage did not become ready within ${readyTimeoutMs / 1000} s (its initialize() has not finished)`)), readyTimeoutMs); }),
        ]).finally(() => clearTimeout(readyTimer));
        driver.useBrokerage(adapter);
      }
      if (live?.dataProvider) driver.loadProvider(loader, live.dataProvider, { projectDir, workspaceDir: algorithm.workspaceDir });
      post({ type: 'started' });
      result = await driver.start();
      // the brokerage's stop() runs in the transport thread: wait for its confirmation (or a few seconds) before the job ends,
      // so that cancellations and the disconnect it performs are not cut short by the host's terminate()
      if (adapter) await adapter.stop();
      if (result && typeof result === 'object' && bridge) {
        // a final sweep in a fresh job, as the backtest does: the managed handles still held afterwards are what the
        // strategy (or a leak) keeps, and they are reported like a backtest's
        await new Promise((resolve) => setImmediate(resolve));
        const swept = bridge.collect({ force: true });
        result.liveHandles = bridge.liveHandles();
        log('Trace', `live: final bridge sweep released ${swept?.released ?? 0} handle(s), ${result.liveHandles} managed handle(s) remain, ${bridge.createdProxies()} proxies created`);
      }
    }
    else if (job === 'generate') result = runGenerateJob({ exports, generate });
    else if (job === 'download') {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      result = await runDownloadJob({ exports, config, log, download });
    }
    else if (job === 'import') result = await runImportJob({ exports, log, import: importJob });
    else throw new Error(`unknown job ${job}`);
    post({ type: 'done', result });
  } catch (e) {
    post({ type: 'error', message: e?.message ?? String(e), stack: e?.managed_stack ?? e?.stack ?? '' });
  } finally {
    clearInterval(heartbeat);
    if (ownTransport) await ownTransport.terminate().catch(() => {});
  }
}

/**
 * The step loop of a backtest, from the state BacktestStart returned to the finished one. Every step is its own JavaScript
 * job (the bridge sweeps between them). Two things end it early: an error after which the data stops moving, and a loop
 * whose continuation never runs (round 104): the runtime reports `deferred` when the engine loop neither parked nor
 * completed because .NET put its continuation on the thread pool, which is the event loop; a turn of the timers lets it
 * run, and when `deferredTimeoutMs` pass without a time slice the backtest fails with a message instead of spinning
 * silently (the heartbeat keeps the watchdog quiet while the loop spins, and maximum-runtime is unbounded by default).
 */
export async function runBacktestLoop({ exports, bridge, sweepLog, state, deferredTimeoutMs = 60_000 }) {
  let stalled = 0, progress = null, deferredSince = null, first = true;
  while (!state.finished) {
    // Every step runs in the check phase of the event loop (an immediate), so that the timers a step arms (a setTimeout of
    // the strategy, the .NET scheduler's tick) run at the next step boundary: an immediate queued from the check phase runs
    // in the next iteration, after its timers phase. A step that ran elsewhere breaks this once: BacktestStart ran in
    // whatever phase resumed the boot (the poll phase after a file read, on the interpreter build) and an immediate queued
    // there runs in the check phase of the same iteration, before any timers phase, so a timer armed during the first
    // step waited for the next iteration, i.e. the end of a run of two steps (round 115). A deferred continuation needs a
    // macrotask of its own: a timer turn, not the setImmediate queue of this one. After either timer turn the step still
    // goes to the check phase, by the immediate below.
    if (state.deferred || first) await new Promise((resolve) => setTimeout(resolve, first ? 0 : 1));
    await new Promise((resolve) => setImmediate(resolve));
    first = false;
    const swept = bridge?.collect(); // not inside `sweepLog?.(...)`: a short-circuited optional call skips its arguments
    if (sweepLog) sweepLog(swept, state);
    const slicesBefore = state.slices;
    state = JSON.parse(exports.BacktestStep());
    if (state.deferred && !state.finished && state.slices === slicesBefore) {
      deferredSince ??= Date.now();
      if (Date.now() - deferredSince > deferredTimeoutMs) {
        throw new Error(`the engine loop has been deferred for ${Math.round((Date.now() - deferredSince) / 1000)} s without a time slice: its continuation never ran (BacktestRuntime.ReleaseGate); the backtest cannot go on (backtest-deferred-timeout-ms)`);
      }
    } else {
      deferredSince = null;
    }
    // an error the runtime could not turn into an ended algorithm: LEAN normally ends on the next step; if the data
    // stops moving instead, the loop must not spin on it forever
    if (state.error || state.hasRuntimeError) {
      const now = `${state.slices}/${state.dataPoints}`;
      stalled = now === progress ? stalled + 1 : 0;
      progress = now;
      if (stalled >= 5) throw new Error(`the backtest stopped making progress after an error: ${state.error ?? 'a runtime error (see the log)'}`);
    }
  }
  return state;
}

/** a positive number under `key` of the engine config file, or the fallback */
function readPositive(configPath, key, fallback) {
  try { return positive(JSON.parse(fs.readFileSync(configPath, 'utf8'))[key], fallback); } catch { return fallback; }
}

/** a positive number of the config, or the fallback */
function positive(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** the `http-timeout-ms` key of the engine config file, 120000 unless it holds a positive number */
export function readHttpTimeout(configPath) {
  try {
    const value = Number(JSON.parse(fs.readFileSync(configPath, 'utf8'))['http-timeout-ms']);
    return Number.isFinite(value) && value > 0 ? value : 120_000;
  } catch {
    return 120_000;
  }
}
