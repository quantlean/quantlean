import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveRuntimeDir } from './runtime-path.mjs';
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
  // LEAN's isolator does not run in wasm (no monitor thread, see docs/09-live.md): its two limits are enforced here instead.
  // `maximum-runtime` (minutes) bounds the whole job; `algorithm-manager-time-loop-maximum` (minutes, LEAN's default 20)
  // bounds the time the engine thread may stay away from its event loop (a step that never returns, a blocking call)
  if (!(timeoutMs > 0)) timeoutMs = minutes(config['maximum-runtime']) * 60_000;
  // the tool jobs (data generate, download, import, the regression catalog) are one long synchronous call with no steps: the
  // step limit does not apply to them, `maximum-runtime` still does
  const stepLimitMs = job === 'backtest' || job === 'live' ? minutes(config['algorithm-manager-time-loop-maximum'], 20) * 60_000 : 0;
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
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      const cleanup = async () => {
        if (transport && !done) await transport.killSwitch();
        await stop();
        if (transport) await transport.terminate();
      };
      cleanup().finally(() => fn(value));
    };
    const timer = timeoutMs > 0 ? setTimeout(() => finish(reject, new Error(`the engine job ran longer than its maximum runtime (${timeoutMs / 60_000} minutes)`)), timeoutMs) : null;
    signal?.addEventListener('abort', () => finish(reject, new Error('engine job aborted')), { once: true });
    // the watchdog: the engine thread sends a heartbeat every second while its event loop turns and says what it parks on
    // before a synchronous call; silence longer than the step limit means a step that does not return or a call that does
    // not answer, and the job ends with a message naming it (the thread itself cannot say anything while it is away)
    let lastBeat = Date.now();
    let blocking = null;
    const watchdog = stepLimitMs > 0 ? setInterval(() => {
      const silence = Date.now() - lastBeat;
      if (silence < stepLimitMs) return;
      const what = blocking ? `blocked in ${blocking.what} since ${new Date(blocking.since).toISOString()}` : 'inside a step of the algorithm (an endless loop, or a call that does not return)';
      // the first step is the algorithm's initialize() and its warm-up, which can legitimately be long (years of history for
      // many symbols): the message says so when the silence began before any step completed
      finish(reject, new Error(`the engine did not return to its event loop for ${Math.round(silence / 60_000)} minutes: ${what}. LEAN's isolator is not available in wasm; this limit is algorithm-manager-time-loop-maximum (${stepLimitMs / 60_000} minutes)`));
    }, 1000) : null;
    watchdog?.unref?.();
    // a transport that fails before the engine is up (its module cannot load, its initialize() throws or the thread dies):
    // the job ends with that message instead of waiting for a `ready` that cannot come; once the engine runs, the lost
    // transport reaches it as `brokerage-lost` (onLost above) and the algorithm ends with a runtime error
    transport?.ready.catch((e) => { if (!started) finish(reject, new Error(`the brokerage transport failed before the engine started: ${e?.message ?? e}`)); });
    const send = (m) => { try { if (host === 'process') worker.send(m); else worker.postMessage(m); } catch {} };
    worker.on('message', (m) => {
      lastBeat = Date.now();
      if (m.type === 'heartbeat') return;
      if (m.type === 'blocking') { blocking = { what: m.what, since: m.since }; return; }
      if (m.type === 'unblocked') { blocking = null; return; }
      if (m.type === 'log') onLog?.(m.level, m.message);
      else if (m.type === 'started') {
        started = true;
        onStarted?.({
          stop: (reason) => send({ type: 'stop', reason }),
          command: (json) => send({ type: 'command', json }),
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

/** a number of minutes from the config (a positive number, possibly fractional), or the fallback */
function minutes(value, fallback = 0) {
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
