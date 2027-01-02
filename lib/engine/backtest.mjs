import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveRuntimeDir } from './runtime-path.mjs';
import { useEngineClock } from './clock.mjs';
import { createBrokerTransport } from '../live/transport.mjs';

const workerPath = fileURLToPath(new URL('./worker.mjs', import.meta.url));
const processHostPath = fileURLToPath(new URL('./process-host.mjs', import.meta.url));

/**
 * Runs one engine job in a dedicated worker thread (one wasm instance per worker) and resolves with the engine summary.
 * The worker is always terminated afterwards: nothing from the run survives (timers, caches).
 *
 * @param {object} o
 * @param {object} o.config          engine configuration (see buildEngineConfig)
 * @param {string} [o.configPath]    where to write it; defaults to <results-destination-folder>/config
 * @param {string} [o.runtimeDir]
 * @param {'backtest'|'regression-catalog'|'live'|'generate'|'download'|'import'} [o.job]
 * @param {{dataProvider?: string, brokerage?: {file: string, settings?: object}}} [o.live]  live job: data provider module and/or JS brokerage
 * @param {(control: {stop(reason?: string): void, command(json: string): void}) => void} [o.onStarted] live job: called once the
 *                                    engine runs, with a handle to stop it or queue a command (also from signals)
 * @param {{entry: string, className?: string, projectDir?: string, workspaceDir?: string}} [o.algorithm] JS/TS algorithm to run through the bridge (otherwise the C# algorithm-type-name)
 * @param {(level:string, message:string)=>void} [o.onLog]
 * @param {(type:string, packet:any)=>void} [o.onPacket]
 * @param {number} [o.timeoutMs]
 * @param {AbortSignal} [o.signal]      aborting rejects the job and terminates the engine host
 * @param {object} [o.generate]        `generate` job: RandomDataGenerator settings (see lib/data/generate.mjs)
 * @param {object} [o.download]        `download` job: data provider module and request (see lib/data/download.mjs)
 * @param {object} [o.import]          `import` job: dataset files and column options (see lib/data/import.mjs)
 * @param {string[]} [o.execArgv]    node flags for the engine host (e.g. --inspect-brk=9229)
 * @param {'worker'|'process'} [o.host] worker thread (default) or a forked child process (needed for the inspector: a
 *                                    worker's inspector is not reachable from outside the process)
 */
export function runEngineJob({ config, configPath, runtimeDir, job = 'backtest', algorithm, live, generate, download, import: importJob, onLog, onPacket, onStarted, timeoutMs = 0, execArgv, host = 'worker', signal }) {
  if (signal?.aborted) return Promise.reject(new Error('engine job aborted'));
  runtimeDir = resolveRuntimeDir(runtimeDir);
  // the engine host runs on UTC (ADR-31, lib/engine/clock.mjs): the worker inherits the zone, and a Date's local getters and
  // constructor then read the algorithm's clock, not the machine's
  const hostZone = useEngineClock();
  // a verbose-only line (the engine's spelling, 'trace'): the run's artifacts must not depend on the machine's zone
  if (hostZone) onLog?.('trace', `the engine runs on UTC (the machine's zone is ${hostZone}): a Date's local and UTC fields both read the algorithm's clock`);
  // LEAN's isolator does not run in wasm (no monitor thread, see docs/09-live.md): its two limits are enforced here instead.
  // `maximum-runtime` (minutes) bounds the whole job; `algorithm-manager-time-loop-maximum` (minutes, LEAN's default 20)
  // bounds the time the engine thread may stay away from its event loop (a step that never returns, a blocking call)
  if (!(timeoutMs > 0)) timeoutMs = minutes(config['maximum-runtime']) * 60_000;
  // the tool jobs (data generate, download, import, the regression catalog) are one long synchronous call with no steps: the
  // step limit does not apply to them, `maximum-runtime` still does
  const stepLimitMs = job === 'backtest' || job === 'live' ? minutes(config['algorithm-manager-time-loop-maximum'], 20) * 60_000 : 0;
  // the loading phase (the boot of the runtime, LEAN's initialization, the strategy's modules) has LEAN's own limit for the
  // creation of the algorithm, `algorithm-creation-timeout` (seconds, 90 in BaseSetupHandler), not the step limit (round 109):
  // a step limit of seconds, set to end a hanging step fast, ended every backtest whose boot took longer than that
  const loadingLimitMs = stepLimitMs > 0 ? seconds(config['algorithm-creation-timeout'], 90) * 1000 : 0;
  const outputDir = config['results-destination-folder'];
  configPath ??= path.join(outputDir, 'config');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

  return new Promise((resolve, reject) => {
    // a JS brokerage runs in its own thread; created here (worker host) so that it outlives an engine crash (kill switch)
    let transport = null;
    let transferList = [];
    if (job === 'live' && live?.brokerage?.file && host !== 'process') {
      const projectDir = algorithm?.projectDir ?? (algorithm?.entry ? path.dirname(path.resolve(algorithm.entry)) : process.cwd());
      transport = createBrokerTransport({
        file: live.brokerage.file, settings: live.brokerage.settings, projectDir, workspaceDir: algorithm?.workspaceDir, config, onLog,
        onLost: (message) => send({ type: 'brokerage-lost', message }),
      });
      live = { ...live, brokerage: { ...live.brokerage, endpoint: transport.engineEndpoint } };
      transferList = [transport.engineEndpoint.eventPort, transport.engineEndpoint.syncPort];
    }
    const jobData = { runtimeDir, configPath, job, algorithm, live, generate, download, import: importJob };
    const worker = host === 'process'
      ? fork(processHostPath, [JSON.stringify(jobData)], { execArgv: execArgv ?? [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
      : new Worker(workerPath, { workerData: jobData, execArgv, transferList });
    const stop = () => (host === 'process' ? Promise.resolve(worker.kill('SIGKILL')) : worker.terminate());
    if (host === 'process') process.once('exit', () => { try { worker.kill('SIGKILL'); } catch {} });
    let settled = false;
    let done = false;
    let started = false;
    let connected = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      const cleanup = async () => {
        // the kill switch is for an engine that died while it was trading: a crash, a step that never returned, the maximum
        // runtime, an abort. A job that failed before the engine started (a module that cannot load, a provider that is not
        // found) never placed an order, and cancelling the account's resting orders for it would be the worst outcome of a
        // typo (round 104); a deployment the algorithm ended itself, with or without a runtime error, has `done` and keeps
        // its open orders, as LEAN does
        // The point of no return is the engine's connect() to the brokerage (`brokerage-connected`, round 105): from there
        // LEAN holds the account's open orders and the algorithm may place its own. A job lost before it (a module that
        // cannot load, a data provider whose initialize() throws or hangs, a refused login) has nothing at the venue to
        // protect, and `started` alone, which precedes the provider's initialize(), used to run the kill switch for those
        const killSwitchDue = host === 'process' && job === 'live' && live?.brokerage?.file;
        // the engine host goes first (round 106): an abort after a SIGINT can hit an algorithm that is still stepping (a slow
        // onEndOfAlgorithm), and a strategy left running while the kill switch cancels its orders would see the cancellations
        // and could place new ones; the transport does not need the engine to run the kill switch
        if (!done && connected) onLog?.('Trace', 'brokerage: the engine host is terminated before the kill switch runs');
        await stop();
        if (!done && connected) {
          const killSwitchTimeoutMs = positiveMs(config['live-brokerage-kill-switch-timeout'], 60_000);
          if (transport) {
            // a thread that is gone, or frozen in a synchronous loop (round 107), cannot run it: a fresh instance does
            const ran = await transport.killSwitch({ timeoutMs: killSwitchTimeoutMs });
            if (!ran) {
              // the thread is ended first (round 110): the verdict rests on its silence, and a thread alive in a long synchronous
              // stretch inside its own kill switch is silent too; left running, it resumed a moment later and cancelled, or
              // liquidated, next to the fresh instance, and a second market order per position flips it instead of closing it
              onLog?.('Trace', 'brokerage: the brokerage thread is terminated before a fresh instance runs the kill switch');
              await transport.terminate();
              await coldKillSwitch({ live, algorithm, config, onLog, killSwitchTimeoutMs, reason: 'the brokerage thread could not run the kill switch' });
            }
          }
          // the process host (--debug inspector) keeps the transport inside the engine process, where a crash takes it along:
          // a fresh instance of the brokerage, in this process, runs the kill switch instead (round 99)
          else if (killSwitchDue) await coldKillSwitch({ live, algorithm, config, onLog, killSwitchTimeoutMs, reason: 'the engine process is gone and its transport with it' });
        } else if (!done && (transport || killSwitchDue)) {
          onLog?.('Trace', `brokerage: the job ended before the engine ${started ? 'connected to the brokerage' : 'started'}, the kill switch is not run (no order was placed)`);
        }
        if (transport) await transport.terminate();
      };
      cleanup().finally(() => fn(value));
    };
    const timer = timeoutMs > 0 ? setTimeout(() => finish(reject, new Error(`the engine job ran longer than its maximum runtime (${timeoutMs / 60_000} minutes)`)), timeoutMs) : null;
    signal?.addEventListener('abort', () => finish(reject, new Error('engine job aborted')), { once: true });
    // the watchdog: the engine thread sends a heartbeat every second while its event loop turns and says what it parks on
    // before a synchronous call; silence longer than the step limit means a step that does not return or a call that does
    // not answer, and the job ends with a message naming it (the thread itself cannot say anything while it is away)
    // Two windows (round 106). Before the algorithm's first step (`algorithm-start`) the watchdog counts the loading phase: the
    // boot of the runtime, LEAN's initialization, the strategy's modules (and the data provider's), whose top level code runs
    // synchronously and used to be bounded by nothing (a `for (;;)` at module level held the CLI forever, since
    // `maximum-runtime` is unbounded by default). The heartbeat flows between the awaits of the boot and once the runtime is
    // initialized (job.mjs), so only a synchronous stretch counts; the window is `algorithm-creation-timeout` (round 109), as
    // in LEAN, whose Loader has that limit and whose loop maximum starts with the loop. The first step then starts its own
    // window, the step limit: the boot is not part of the first loop iteration (round 105). With a debugger wait
    // (--inspect-brk) the loading window is off: the host is paused by design until someone attaches.
    const debuggerWaits = (execArgv ?? []).some((a) => /^--inspect(-brk|-wait)/.test(String(a)));
    let lastBeat = debuggerWaits ? null : Date.now();
    let phase = 'loading';
    let blocking = null;
    const watchdog = stepLimitMs > 0 ? setInterval(() => {
      if (lastBeat === null) return;
      const silence = Date.now() - lastBeat;
      if (phase === 'loading') {
        if (silence < loadingLimitMs) return;
        const what = blocking ? `blocked in ${blocking.what} since ${new Date(blocking.since).toISOString()}` : 'loading the runtime and the modules of the strategy (and of the data provider): the top level code of a module does not return (an endless loop, a cycle that never settles)';
        finish(reject, new Error(`the engine did not reach the algorithm's first step for ${Math.round(silence / 1000)} seconds: ${what}. LEAN's isolator is not available in wasm; this limit is algorithm-creation-timeout (${loadingLimitMs / 1000} seconds)`));
        return;
      }
      if (silence < stepLimitMs) return;
      const minutes = Math.round(silence / 60_000);
      const limit = `LEAN's isolator is not available in wasm; this limit is algorithm-manager-time-loop-maximum (${stepLimitMs / 60_000} minutes)`;
      const what = blocking ? `blocked in ${blocking.what} since ${new Date(blocking.since).toISOString()}` : 'inside a step of the algorithm (an endless loop, or a call that does not return)';
      // the first step is the algorithm's initialize() and its warm-up, which can legitimately be long (years of history for
      // many symbols): the message says so when the silence began before any step completed
      finish(reject, new Error(`the engine did not return to its event loop for ${minutes} minutes: ${what}. ${limit}`));
    }, 1000) : null;
    watchdog?.unref?.();
    // a transport that fails before the engine is up (its module cannot load, its initialize() throws or the thread dies):
    // the job ends with that message instead of waiting for a `ready` that cannot come; once the engine runs, the lost
    // transport reaches it as `brokerage-lost` (onLost above) and the algorithm ends with a runtime error
    transport?.ready.catch((e) => { if (!started) finish(reject, new Error(`the brokerage transport failed before the engine started: ${e?.message ?? e}`)); });
    const send = (m) => { try { if (host === 'process') worker.send(m); else worker.postMessage(m); } catch {} };
    worker.on('message', (m) => {
      // only a heartbeat counts: the timer of the engine thread between steps, and the beat the result handler posts once a
      // second from inside a step as time slices complete (HostHeartbeat). A log line, a packet or a blocking note is posted
      // from inside a slice too (LEAN traces every order request) and must not keep the watchdog quiet (round 105)
      if (m.type === 'heartbeat') { if (lastBeat !== null) lastBeat = Date.now(); return; }
      if (m.type === 'algorithm-start') { lastBeat = Date.now(); phase = 'running'; return; }
      if (m.type === 'blocking') { blocking = { what: m.what, since: m.since }; return; }
      if (m.type === 'unblocked') { blocking = null; return; }
      if (m.type === 'brokerage-connected') { connected = true; return; }
      if (m.type === 'log') onLog?.(m.level, m.message);
      else if (m.type === 'started') {
        started = true;
        onStarted?.({
          stop: (reason) => send({ type: 'stop', reason }),
          command: (json) => send({ type: 'command', json }),
          /** the synchronous call the engine thread is parked in, if any ({what, since}): a host about to abort can wait for it */
          blocked: () => blocking,
          /** the last resort of a host that waited long enough: the engine is terminated, the brokerage gets its kill switch */
          abort: (reason) => finish(reject, new Error(`the engine job was aborted: ${reason ?? 'no reason given'}`)),
        });
      }
      else if (m.type === 'packet') onPacket?.(m.packetType, safeParse(m.json));
      else if (m.type === 'done') { done = true; finish(resolve, m.result); }
      else if (m.type === 'error') finish(reject, Object.assign(new Error(m.message), { managedStack: m.stack }));
    });
    worker.on('error', (e) => finish(reject, e));
    worker.on('exit', (code) => { if (!settled) finish(reject, new Error(`engine worker exited with code ${code}`)); });
  });
}

/**
 * The kill switch without the engine's transport: a fresh brokerage instance in a new thread connects, cancels the open
 * orders (or liquidates, per its `static killSwitch`) and goes away. Used when the engine ran in a child process whose
 * transport died with it, and (round 107) when the transport thread is gone or frozen and cannot run it; bounded, and
 * never throws.
 */
async function coldKillSwitch({ live, algorithm, config, onLog, killSwitchTimeoutMs = 60_000, reason = 'the engine process is gone and its transport with it' }, { readyTimeoutMs = 60_000 } = {}) {
  onLog?.('Error', `brokerage: ${reason}; a fresh brokerage instance runs the kill switch`);
  const projectDir = algorithm?.projectDir ?? (algorithm?.entry ? path.dirname(path.resolve(algorithm.entry)) : process.cwd());
  let fresh = null;
  try {
    fresh = createBrokerTransport({ file: live.brokerage.file, settings: live.brokerage.settings, projectDir, workspaceDir: algorithm?.workspaceDir, config, onLog, onLost: () => {} });
    await Promise.race([fresh.ready, new Promise((_, reject) => setTimeout(() => reject(new Error(`the brokerage did not become ready within ${readyTimeoutMs / 1000} s`)), readyTimeoutMs).unref())]);
    await fresh.killSwitch({ timeoutMs: killSwitchTimeoutMs });
  } catch (e) {
    onLog?.('Error', `brokerage: the cold kill switch failed: ${e?.message ?? e}`);
  } finally {
    try { await fresh?.terminate(); } catch {}
  }
}

/** a number of minutes from the config (a positive number, possibly fractional), or the fallback */
function minutes(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** a number of seconds from the config (a positive number, possibly fractional), or the fallback */
function seconds(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** a positive number of milliseconds from the config, or the fallback */
function positiveMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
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
