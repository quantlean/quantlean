/**
 * The live loop on the JavaScript side (PLAN §7.4). Runs inside the engine worker/process next to the wasm runtime:
 *   LiveStart → provider.start() → step every `live-step-interval` ms (and after pushed data) → LiveStop on
 *   QuitCommand / signal / provider request → final LiveResult packet.
 * Commands: `command-*.json` files in the output folder (written by `quantlean live stop|liquidate|submit-order|...`) are
 * queued to the engine; each result comes back as a CommandResult packet and is written as `result-<id>.json`.
 * A JavaScript brokerage (BrokerAdapter, phase 8) plugs in with useBrokerage(): its events and data arrive from the transport
 * thread, and it can replace the data provider.
 */
import fs from 'node:fs';
import path from 'node:path';
import { packTradeBars, packQuoteBars, packTicks, pickDataProvider } from './data-provider.mjs';
import { LIVE_EXPORTS, LIVE_ALIASES } from './exports.mjs';
import { resolveModulePath, looksLikePath } from '../loader/resolve.mjs';

export { LIVE_EXPORTS };

/** The object handed to data providers (see types/live.d.ts LiveEngine) */
export class LiveEngine {
  constructor(driver) {
    this.driver = driver;
    this.dataFolder = driver.config['data-folder'];
    this.config = driver.config;
  }
  get state() { return this.driver.state; }
  /** manual clock: sets the engine time (Date | ms | ISO) */
  setTime(time) { this.driver.setTime(time); }
  /** runs one engine step now (manual clock: after pushing the data of the current time) */
  step() { return this.driver.step('provider'); }
  /** asks the algorithm to stop (OnEndOfAlgorithm, final results) */
  stop() { this.driver.requestStop('provider'); }
  pushTradeBars(symbolId, bars, { exchangeTime = false, periodMs } = {}) {
    return this.driver.push('PushTradeBars', symbolId, packTradeBars(bars, periodMs ?? 60_000), exchangeTime);
  }
  pushQuoteBars(symbolId, bars, { exchangeTime = false, periodMs } = {}) {
    return this.driver.push('PushQuoteBars', symbolId, packQuoteBars(bars, periodMs ?? 60_000), exchangeTime);
  }
  pushTicks(symbolId, ticks, { exchangeTime = false } = {}) {
    return this.driver.push('PushTicks', symbolId, packTicks(ticks), exchangeTime);
  }
  /** queues a LEAN command JSON (see docs/09-live.md) */
  command(json) { this.driver.enqueueCommand(typeof json === 'string' ? json : JSON.stringify(json)); }
  /** writes to the algorithm log (host side) */
  log(message) { this.driver.log('Trace', String(message)); }
}

export class LiveDriver {
  /**
   * @param {object} o
   * @param {object} o.exports   Exports class of the wasm runtime
   * @param {object} [o.bridge]  the JS ↔ C# bridge: collect() between steps releases the handles of collected proxies
   * @param {object} o.config    engine config (JSON written to <output>/config)
   * @param {string} o.outputDir
   * @param {(level:string, message:string)=>void} o.log
   * @param {(type:string, json:string)=>void} o.onPacket
   * @param {(result:object)=>void} o.onDone
   */
  constructor({ exports, bridge, config, outputDir, log, onPacket, onDone }) {
    this.exports = exports;
    this.bridge = bridge ?? null;
    this.config = config;
    this.outputDir = outputDir;
    this.log = log;
    this.emitPacket = onPacket;
    this.onDone = onDone;
    this.state = null;
    this.provider = null;
    this.brokerage = null;
    this.engine = new LiveEngine(this);
    this.timer = null;
    this.commandTimer = null;
    this.stepScheduled = false;
    this.stepRequested = false;
    this.againDepth = 0;
    this.earlyStop = null;
    this.errorSteps = 0;
    this.finished = false;
    this.finalResult = null;
    this.pendingSubscriptions = [];
    this.stepInterval = Number(config['live-step-interval'] ?? 250);
    this.stepOnData = config['live-step-on-data'] !== false;
    // an engine continuation that .NET deferred to the thread pool (the event loop) and that never runs (round 106, the live
    // twin of backtest-deferred-timeout-ms): the loop reports `deferred` step after step, nothing moves, and neither a stop
    // nor a QuitCommand can end it, since both need that continuation; after this long without a data point the deployment
    // ends with a message instead of spinning
    this.deferredTimeoutMs = positiveNumber(config['live-deferred-timeout-ms'], 60_000);
    this.deferredSince = null;
    this.deferredProgress = null;
    this.stopPending = null;
    // step log (`--verbose`): one trace line per `step-log-interval` ms with the steps taken, the engine time and the data counters
    this.stepLog = config['step-log'] === true || config['step-log'] === 'true';
    this.stepLogInterval = Math.max(100, Number(config['step-log-interval'] ?? 1000));
    this.stepStats = { since: Date.now(), reasons: {}, pushedPoints: 0, pushCalls: 0, brokerageEvents: 0, lastDataPoints: 0, startedAt: Date.now(), sweeps: 0, released: 0, sweepMs: 0, liveProxies: null };
    this.seenCommands = new Set();
    this.done = new Promise((resolve) => { this._resolveDone = resolve; });
  }

  /** Host imports for bootRuntime (registered before any managed code runs) */
  hostImports() {
    return {
      dataSubscribe: (json) => this.onSubscribe(JSON.parse(json)),
      dataUnsubscribe: (json) => this.onUnsubscribe(JSON.parse(json)),
    };
  }

  /** Intercepts packets before they go to the parent: command results become result-<id>.json files */
  onPacket(type, json) {
    if (type === 'CommandResult') {
      try {
        const packet = JSON.parse(json);
        // every command the driver hands to the engine carries an id (pollCommands gives a file's command the file's id), so
        // the engine's answer, a refusal included, names its result file; the copy LEAN's result handler sends has no id
        if (packet.id) this.writeCommandResult(packet.id, packet.result ?? packet);
      } catch (e) {
        this.log('Error', `live: cannot write command result: ${e?.message ?? e}`);
      }
    } else if (type === 'LiveResult') {
      try {
        const packet = JSON.parse(json);
        if (packet.statistics && Object.keys(packet.statistics).length) this.finalResult = packet;
      } catch {}
    }
    this.emitPacket(type, json);
  }

  /** result-<id>.json, written whole (a rename): the CLI polls for the file and must never read a half-written one */
  writeCommandResult(id, result) {
    const file = path.join(this.outputDir, `result-${id}.json`);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(result, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }

  /** Loads the data provider module through the strategy's ClientLoader */
  loadProvider(loader, spec, { projectDir, workspaceDir }) {
    const file = resolveProviderModule(spec, { projectDir, workspaceDir, cwd: process.cwd() });
    if (!file) throw new Error(`quantlean: cannot find the live data provider '${spec}' (a path, or modules/${spec}.data.ts in the project or the workspace)`);
    Object.assign(loader.aliases, LIVE_ALIASES);
    const moduleExports = loader.loadFile(file);
    this.provider = pickDataProvider(moduleExports, file);
    this.providerFile = file;
    if (!this.provider.subscriptions) this.provider.subscriptions = new Map();
    return this.provider;
  }

  /** A JavaScript brokerage (engine side adapter); without a --data-provider-live module it also feeds the market data */
  useBrokerage(adapter) {
    this.brokerage = adapter;
    adapter.attach(this);
    if (!this.provider && adapter.info?.providesData !== false) {
      this.provider = adapter.dataProvider;
      this.providerFile = `${adapter.info?.brokerageName ?? 'brokerage'} (brokerage)`;
    }
  }

  /** Starts the engine and the provider */
  async start() {
    if (this.earlyStop) return this.endBeforeStart();
    if (!this.provider) throw new Error('quantlean: live deploy needs a data provider (--data-provider-live, or a brokerage that provides data)');
    this.provider.engine = this.engine;
    // bounded like the brokerage's readiness (round 105): a provider whose initialize() never settles (a login against a
    // dead host) held the deployment silently, with no step for the watchdog to miss and no command poller to answer a stop
    const readyTimeoutMs = Math.max(1000, Number(this.config['live-data-provider-ready-timeout']) || 60_000);
    if (typeof this.provider.initialize === 'function') {
      let timer;
      await Promise.race([
        Promise.resolve().then(() => this.provider.initialize(this.engine)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`quantlean: the live data provider ${path.basename(this.providerFile ?? 'inline')} did not finish initialize() within ${readyTimeoutMs / 1000} s (live-data-provider-ready-timeout)`)), readyTimeoutMs); }),
      ]).finally(() => clearTimeout(timer));
    }
    // a stop asked while the provider was initializing (a SIGINT during a long login) must not start the deployment
    if (this.earlyStop) return this.endBeforeStart();
    this.log('Trace', `live: starting the engine (${this.provider.clock === 'manual' ? 'manual clock' : 'real time clock'}, data provider ${path.basename(this.providerFile ?? 'inline')}${this.brokerage ? `, brokerage ${this.brokerage.info?.brokerageName ?? 'JsBrokerage'}` : ''})`);
    const blockingHooks = globalThis.__quantleanEngineBlocking;
    blockingHooks?.begin("the first step of the algorithm (LiveStart: initialize(), the warm-up and the first slices of data; a long history request here needs a higher algorithm-manager-time-loop-maximum)");
    try { this.state = JSON.parse(this.exports.LiveStart()); } finally { blockingHooks?.end(); }
    for (const config of this.pendingSubscriptions.splice(0)) this.provider.subscribe?.(config);
    if (this.state.finished) {
      // failed during setup/initialization (the runtime error went out as a packet)
      this.finish();
      return this.done;
    }
    this.timer = setInterval(() => this.step('timer'), this.stepInterval);
    this.commandTimer = setInterval(() => this.pollCommands(), Math.max(this.stepInterval, 200));
    this.pollCommands();
    // the provider's start() is not awaited: a real-clock provider may keep its promise pending for as long as it streams
    // (or forever), and the deployment must still end when the algorithm does; a rejection ends it with the error
    Promise.resolve().then(() => this.provider.start?.()).catch((e) => {
      this.log('Error', `live: the data provider failed: ${e?.stack ?? e}`);
      this.requestStop('provider-error');
    });
    return this.done;
  }

  onSubscribe(config) {
    if (!this.provider || !this.state) { this.pendingSubscriptions.push(config); return; }
    try { this.provider.subscribe?.(config); } catch (e) { this.log('Error', `live: provider.subscribe failed: ${e?.stack ?? e}`); }
  }

  onUnsubscribe(config) {
    try { this.provider?.unsubscribe?.(config); } catch (e) { this.log('Error', `live: provider.unsubscribe failed: ${e?.stack ?? e}`); }
  }

  setTime(time) {
    const ms = time instanceof Date ? time.getTime() : typeof time === 'number' ? time : Date.parse(time);
    if (Number.isNaN(ms)) throw new Error(`quantlean: invalid time ${JSON.stringify(time)}`);
    this.exports.LiveSetTime(ms);
  }

  push(method, symbolId, packed, exchangeTime) {
    if (this.finished) return 0;
    const n = this.exports[method](symbolId, packed, exchangeTime);
    this.stepStats.pushedPoints += n;
    this.stepStats.pushCalls++;
    if (n > 0 && this.stepOnData && this.provider?.clock !== 'manual') this.scheduleStep('data');
    return n;
  }

  /** a step on the next turn of the event loop (coalesced) */
  /** the host asked to stop before the engine started (a SIGINT while the brokerage or the provider was connecting) */
  endBeforeStart() {
    this.log('Trace', `live: stopped before the start (${this.earlyStop})`);
    this.state = { finished: true, status: 'Stopped', steps: 0, dataPoints: 0 };
    this.finish();
    return this.done;
  }

  /**
   * @param {string} reason
   * @param {{timer?: boolean}} [o] `timer`: a timer turn instead of the setImmediate queue, for a deferred engine continuation,
   *   which the thread pool runs from a timer; the setImmediate queue of this turn runs before it and spun the loop (round 106)
   */
  scheduleStep(reason, { timer = false } = {}) {
    if (this.finished || this.stepScheduled) return;
    this.stepScheduled = true;
    const run = () => { this.stepScheduled = false; this.step(reason); };
    if (timer) setTimeout(run, 1); else setImmediate(run);
  }

  step(reason) {
    if (this.finished) return this.state;
    if (this.stepping) {
      // asked from inside a step (a manual-clock provider pushing and stepping from a subscribe callback): the data it pushed
      // must reach the algorithm, so one more step follows this one
      this.stepRequested = true;
      return this.state;
    }
    this.stepping = true;
    try {
      // the brokerage's events first (fills, account changes, the answers of the cash sync and the reconciliation): what they
      // run in the strategy runs inside this step, and the slices the step releases see the orders as the brokerage reports them
      const applied = this.brokerage?.flushEvents?.() ?? 0;
      this.stepStats.brokerageEvents += applied;
      this.state = JSON.parse(this.exports.LiveStep());
      this.watchRuntimeError();
      this.watchDeferred();
      // each step is its own job (setImmediate/timer), so proxies dropped by the strategy can go now
      const sweep = this.bridge?.collect();
      if (sweep) {
        this.stepStats.sweeps++; this.stepStats.released += sweep.released; this.stepStats.sweepMs += sweep.ms; this.stepStats.liveProxies = sweep.live;
        if (this.stepLog) this.log('Trace', `bridge sweep: step ${this.state?.steps ?? '?'}, released ${sweep.released} handle(s) in ${sweep.ms.toFixed(0)} ms, ${sweep.live} live proxies of ${sweep.created} created, gc ${sweep.gc ? 'ran' : 'unavailable'}`);
      }
    } catch (e) {
      this.log('Error', `live: step (${reason}) failed: ${e?.managed_stack ?? e?.stack ?? e}`);
      this.state = { ...(this.state ?? {}), finished: true, hasRuntimeError: true, error: e?.message ?? String(e) };
    } finally {
      this.stepping = false;
    }
    if (this.stepLog) this.logStep(reason);
    if (this.state.finished) this.finish();
    else if (this.state.deferred) {
      // an engine continuation the runtime had to defer (see LiveRuntime.ReleaseGate): it runs on the thread pool, which is
      // the event loop, so the next step must wait for a new macrotask; a synchronous step here would see `deferred` again
      // and recurse until the stack overflows
      this.stepRequested = false;
      this.scheduleStep(`${reason}:again`, { timer: true });
    } else if (this.stepRequested) {
      // a step asked during this one (a manual-clock provider pushing and stepping from a subscribe callback): the data it
      // pushed must reach the algorithm, so one more step follows at once; a request made during that one is scheduled,
      // so a provider that steps from every data callback cannot recurse without bound
      this.stepRequested = false;
      if (this.provider?.clock === 'manual' && this.againDepth === 0) {
        this.againDepth++;
        try { this.step(`${reason}:again`); } finally { this.againDepth--; }
      } else this.scheduleStep(`${reason}:again`);
    }
    return this.state;
  }

  /**
   * the engine reports a runtime error but the algorithm has not ended: LEAN's manager normally ends it on the next step;
   * if it does not, the deployment is stopped, and failing that, ended from here, instead of running on in an error state
   */
  watchRuntimeError() {
    if (!this.state?.hasRuntimeError || this.state.finished) { this.errorSteps = 0; return; }
    this.errorSteps++;
    if (this.errorSteps === 10) {
      this.log('Error', `live: the engine reports a runtime error (${this.state.error ?? 'see the log'}) and has not ended after 10 steps: stopping the algorithm`);
      this.requestStop('runtime-error');
    } else if (this.errorSteps >= 20) {
      this.log('Error', `live: the algorithm did not end after the runtime error: ending the deployment`);
      this.state = { ...this.state, finished: true };
    }
  }

  /**
   * the engine loop stays `deferred` (its continuation sits in the thread pool, nothing parks or completes) and no data point
   * arrives for live-deferred-timeout-ms: the deployment ends with a message, as the backtest loop does. A stop asked meanwhile
   * is named: LiveStop could not deliver it (the gate is empty while the continuation is pending)
   */
  watchDeferred() {
    if (!this.state?.deferred || this.state.finished) { this.deferredSince = null; return; }
    const progress = String(this.state.dataPoints ?? 0);
    const now = Date.now();
    if (this.deferredSince === null || progress !== this.deferredProgress) {
      this.deferredSince = now;
      this.deferredProgress = progress;
      return;
    }
    if (now - this.deferredSince <= this.deferredTimeoutMs) return;
    const seconds = Math.round((now - this.deferredSince) / 1000);
    const message = `the engine loop has been deferred for ${seconds} s without a data point: its continuation never ran (LiveRuntime.ReleaseGate)${this.stopPending ? `, and the stop asked meanwhile (${this.stopPending}) could not reach it` : ''}; the deployment cannot go on (live-deferred-timeout-ms)`;
    this.log('Error', `live: ${message}`);
    this.state = { ...this.state, finished: true, hasRuntimeError: true, error: message };
  }

  /** `--verbose`: a trace line at most every stepLogInterval ms (and on the final step) summarizing the steps since the last one */
  logStep(reason) {
    const stats = this.stepStats;
    stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
    const now = Date.now();
    const final = !!this.state?.finished;
    if (now - stats.since < this.stepLogInterval && !final) return;
    const state = this.state ?? {};
    const dataPoints = Number(state.dataPoints ?? 0);
    // fixed order, not the order the reasons first happened in: a line is stable whatever the timing of timers vs commands
    const reasons = Object.entries(stats.reasons).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k} ${v}`).join(', ');
    const engineTime = state.utcTime ? String(state.utcTime).replace('T', ' ').slice(0, 19) : '-';
    const elapsed = ((now - stats.startedAt) / 1000).toFixed(1);
    this.log('Trace', `live step #${state.steps ?? '?'}${final ? ' (final)' : ''}: ${reasons || 'no steps'}; engine time ${engineTime}${state.manualClock ? ' (manual clock)' : ''}, status ${state.status ?? '-'}, data points ${dataPoints} (+${dataPoints - stats.lastDataPoints}), pushed ${stats.pushedPoints} in ${stats.pushCalls} call(s)${this.brokerage ? `, brokerage events ${stats.brokerageEvents}` : ''}, subscriptions ${Array.isArray(state.subscriptions) ? state.subscriptions.length : '-'}, pending commands ${state.pendingCommands ?? 0}, bridge ${stats.sweeps} gc run(s) released ${stats.released} handle(s) in ${stats.sweepMs.toFixed(0)} ms (live proxies ${stats.liveProxies ?? this.bridge?.liveProxies?.() ?? '-'}, managed handles ${this.bridge?.liveHandles?.() ?? '-'}, proxies created ${this.bridge?.createdProxies?.() ?? '-'}), elapsed ${elapsed} s`);
    stats.since = now;
    stats.reasons = {};
    stats.pushedPoints = 0;
    stats.pushCalls = 0;
    stats.brokerageEvents = 0;
    stats.lastDataPoints = dataPoints;
    stats.sweeps = 0; stats.released = 0; stats.sweepMs = 0;
  }

  requestStop(reason) {
    if (this.finished) return;
    if (!this.state) { this.earlyStop = reason; return; } // before start(): start() ends at once
    this.log('Trace', `live: stop requested (${reason})`);
    try {
      // the fills reported since the last step reach the portfolio before onEndOfAlgorithm
      if (!this.stepping) this.stepStats.brokerageEvents += this.brokerage?.flushEvents?.() ?? 0;
      this.state = JSON.parse(this.exports.LiveStop());
    } catch (e) {
      this.log('Error', `live: stop failed: ${e?.managed_stack ?? e?.stack ?? e}`);
      this.state = { ...(this.state ?? {}), finished: true, hasRuntimeError: true, error: e?.message ?? String(e) };
    }
    if (this.stepLog) this.logStep(`stop:${reason}`);
    if (this.state.finished) this.finish();
    // the loop exits on its next release; while its continuation is deferred no release can reach it, and the deferred
    // watch above ends the deployment naming this stop if it never comes back
    else if (this.state.deferred) this.stopPending = reason;
  }

  enqueueCommand(json) {
    this.exports.LiveCommand(json);
    if (this.provider?.clock === 'manual') this.step('command');
    else this.scheduleStep('command');
  }

  pollCommands() {
    if (this.finished) return;
    let names;
    try { names = fs.readdirSync(this.outputDir).filter((n) => /^command.*\.json$/.test(n)).sort(); } catch { return; }
    for (const name of names) {
      const file = path.join(this.outputDir, name);
      if (this.seenCommands.has(file)) continue;
      let text;
      try { text = fs.readFileSync(file, 'utf8'); fs.unlinkSync(file); } catch { continue; }
      this.seenCommands.add(file);
      if (!text.trim()) continue;
      this.log('Trace', `live: command ${name}`);
      // the id of the file (command-<id>.json) is the id of its command: a command whose JSON names none gets it, so that the
      // engine's answer, a refusal included, lands in result-<id>.json whatever else is queued (before round 105 the id of
      // the last file polled stood for every id-less answer); a file that is not JSON is answered here, the engine never
      // sees it
      const fileId = /^command-(.+)\.json$/.exec(name)?.[1] ?? null;
      let command;
      try { command = JSON.parse(text); } catch (e) {
        this.log('Error', `live: command ${name} is not JSON: ${e?.message ?? e}`);
        if (fileId) { try { this.writeCommandResult(fileId, { CommandName: 'unknown command', Success: false, Error: `the command file is not JSON: ${e?.message ?? e}` }); } catch {} }
        continue;
      }
      if (fileId && command && typeof command === 'object' && !Array.isArray(command) && command.Id == null && command.id == null) command.Id = fileId;
      try { this.enqueueCommand(JSON.stringify(command)); } catch (e) {
        this.log('Error', `live: command ${name} failed: ${e?.message ?? e}`);
        const id = command?.Id ?? command?.id ?? fileId;
        if (id) { try { this.writeCommandResult(id, { CommandName: 'unknown command', Success: false, Error: `the engine could not take the command: ${e?.message ?? e}` }); } catch {} }
      }
    }
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    clearInterval(this.timer);
    clearInterval(this.commandTimer);
    const unapplied = this.brokerage?.pendingEvents?.length ?? 0;
    if (unapplied) this.log('Trace', `live: ${unapplied} brokerage event(s) arrived after the algorithm ended and were not applied`);
    try { this.provider?.stop?.(); } catch (e) { this.log('Error', `live: provider.stop failed: ${e?.message ?? e}`); }
    try { this.brokerage?.stop(); } catch (e) { this.log('Error', `live: brokerage.stop failed: ${e?.message ?? e}`); }
    // the final LiveResult packet is truncated (LEAN sends charts/statistics through the status file): read <id>.json
    let status = null;
    try { status = JSON.parse(fs.readFileSync(path.join(this.outputDir, `${this.state?.algorithmId}.json`), 'utf8')); } catch {}
    const result = {
      status: this.state?.status,
      algorithmId: this.state?.algorithmId,
      hasRuntimeError: !!this.state?.hasRuntimeError,
      error: this.state?.error ?? null,
      steps: this.state?.steps ?? 0,
      dataPoints: this.state?.dataPoints ?? 0,
      resultsFolder: this.outputDir,
      statistics: status?.statistics ?? this.finalResult?.statistics ?? null,
      runtimeStatistics: status?.runtimeStatistics ?? this.finalResult?.runtimeStatistics ?? null,
      orders: status?.orders ?? this.finalResult?.orders ?? null,
      holdings: status?.holdings ?? this.finalResult?.holdings ?? null,
      cash: status?.cash ?? this.finalResult?.cash ?? null,
      state: status?.state ?? null,
    };
    this.onDone?.(result);
    this._resolveDone?.(result);
  }
}

/** a positive number of the config, or the fallback */
function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** `<path>` | `<name>` → modules/<name>.data.<ext> | modules/<name>.<ext> in the project, then the workspace (resolve.mjs variants) */
export function resolveProviderModule(spec, { projectDir, workspaceDir, cwd }) {
  if (!spec) return null;
  const tryFile = (p) => resolveModulePath(p);
  if (looksLikePath(spec)) {
    for (const base of [cwd, projectDir, workspaceDir]) {
      if (!base) continue;
      const hit = tryFile(path.resolve(base, spec));
      if (hit) return hit;
    }
    return null;
  }
  for (const base of [projectDir, workspaceDir]) {
    if (!base) continue;
    const hit = tryFile(path.join(base, 'modules', `${spec}.data`)) ?? tryFile(path.join(base, 'modules', spec));
    if (hit) return hit;
  }
  return null;
}

