/**
 * Optimization orchestration: port of QuantConnect.Optimizer.LeanOptimizer on a pool of engine workers.
 *
 * The strategy emits parameter sets; the optimizer runs one backtest per set (up to maximumConcurrentBacktests at a time,
 * the rest queued), feeds the results back and ends when the strategy has nothing left to run or the target value is
 * reached. Backtest execution is injected (`runBacktest(parameterSet, backtestId, signal) → Promise<result|null>`) so the
 * orchestration is testable without the engine.
 */
import { randomUUID } from 'node:crypto';
import { OptimizationResult } from './strategies.mjs';

export class LeanOptimizer {
  /**
   * @param {object} o
   * @param {import('./strategies.mjs').StepBaseOptimizationStrategy} o.strategy  initialized strategy
   * @param {import('./objectives.mjs').Target} o.target
   * @param {import('./objectives.mjs').Constraint[]} [o.constraints]
   * @param {number} [o.maximumConcurrentBacktests] 0 = unlimited
   * @param {(parameterSet: import('./parameters.mjs').ParameterSet, backtestId: string, signal: AbortSignal) => Promise<object|null>} o.runBacktest
   *        runs one backtest and resolves with the parsed result JSON (null/undefined or a rejection count as a failed backtest)
   * @param {(level: string, message: string) => void} [o.log]
   * @param {string} [o.optimizationId]
   * @param {number} [o.updateIntervalMs] progress log interval (LEAN optimization-update-interval, 10 s)
   */
  constructor({ strategy, target, constraints = [], maximumConcurrentBacktests = 0, runBacktest, log = () => {}, optimizationId = randomUUID(), updateIntervalMs = 10_000 }) {
    if (!strategy?.parameters?.length) throw new Error('Cannot start an optimization job with no parameter to optimize');
    if (!target?.target) throw new Error('Cannot start an optimization job with no target to optimize');
    this.strategy = strategy;
    this.target = target;
    this.constraints = constraints;
    this.maximumConcurrentBacktests = maximumConcurrentBacktests;
    this._runBacktest = runBacktest;
    this.log = log;
    this.optimizationId = optimizationId;
    this.updateIntervalMs = updateIntervalMs;
    /** @type {Map<string, {parameterSet: ParameterSet, controller: AbortController, startedAt: number}>} */
    this.running = new Map();
    /** @type {ParameterSet[]} */
    this.pending = [];
    this.completed = 0;
    this.failed = 0;
    this.status = 'New';
    this.startedAt = Date.now();
    this.lastUpdate = 0;
    /** @type {Array<{backtestId: string, parameterSet: ParameterSet, result: object|null, durationMs: number}>} every finished backtest */
    this.results = [];
    this._ended = null;
    this._resolveEnded = null;
    this.strategy.onNewParameterSet((parameterSet) => {
      if (!parameterSet) {
        this.log('Error', `Strategy.NewParameterSet(${this.logDetails()}): generated a null ParameterSet instance`);
        return;
      }
      this.launch(parameterSet);
    });
  }

  /** LeanOptimizer.Start: asks the strategy for the first parameter sets; resolves with the solution when the optimization ends */
  start() {
    this._ended = new Promise((resolve) => { this._resolveEnded = resolve; });
    this.strategy.pushNewResults(OptimizationResult.Initial);
    if (this.running.size === 0) {
      this.setStatus('Aborted');
      throw new Error(`LeanOptimizer.Start(${this.logDetails()}): failed to start`);
    }
    this.log('Trace', `LeanOptimizer.Start(${this.logDetails()}): start ended. Waiting on ${this.running.size + this.pending.length} backtests`);
    this.setStatus('Running');
    this.processUpdate(true);
    return this._ended;
  }

  /** abort the optimization (Ctrl+C): running backtests are cancelled and counted as failed */
  abort() {
    this.setStatus('Aborted');
    this.cleanUp();
    this._resolveEnded?.(this.strategy.solution);
  }

  getCurrentEstimate() {
    return this.strategy.getTotalBacktestEstimate();
  }

  /** LeanOptimizer.GetRuntimeStatistics */
  getRuntimeStatistics() {
    const ended = this.completed + this.failed;
    const runtime = Date.now() - this.startedAt;
    return {
      Completed: String(this.completed),
      Failed: String(this.failed),
      Running: String(this.running.size),
      'In Queue': String(this.pending.length),
      'Average Length': hms(ended > 0 ? runtime / ended : 0),
      'Total Runtime': hms(runtime),
    };
  }

  logDetails() {
    return `OID ${this.optimizationId}`;
  }

  setStatus(status) {
    if (this.status !== 'Aborted' && this.status !== 'Completed') this.status = status;
  }

  launch(parameterSet) {
    if (this.status === 'Completed' || this.status === 'Aborted') return;
    if (this.maximumConcurrentBacktests > 0 && this.running.size >= this.maximumConcurrentBacktests) {
      this.pending.push(parameterSet);
      return;
    }
    const backtestId = randomUUID();
    const controller = new AbortController();
    this.running.set(backtestId, { parameterSet, controller, startedAt: Date.now() });
    this.log('Trace', `LeanOptimizer.LaunchLeanForParameterSet(${this.logDetails()}): launched backtest '${backtestId}' with parameters '${parameterSet}'`);
    Promise.resolve()
      .then(() => this._runBacktest(parameterSet, backtestId, controller.signal))
      .then((result) => this.newResult(result ?? null, backtestId), (error) => {
        this.log('Error', `LeanOptimizer.LaunchLeanForParameterSet(${this.logDetails()}): backtest '${backtestId}' failed: ${error?.message ?? error}`);
        this.newResult(null, backtestId);
      });
    this.processUpdate();
  }

  /** LeanOptimizer.NewResult */
  newResult(result, backtestId) {
    const entry = this.running.get(backtestId);
    if (!entry) {
      // cancelled by cleanUp() or unknown
      if (this.status !== 'Aborted' && this.status !== 'Completed') {
        this.failed++;
        this.log('Error', `LeanOptimizer.NewResult(${this.logDetails()}): Optimization compute job with id '${backtestId}' was not found`);
      }
      return;
    }
    this.running.delete(backtestId);
    const { parameterSet, startedAt } = entry;
    if (this.pending.length) this.launch(this.pending.shift());

    let optimizationResult = new OptimizationResult(null, parameterSet, backtestId);
    if (result == null) {
      this.failed++;
      this.log('Error', `LeanOptimizer.NewResult(${this.logDetails()}): Got null/empty backtest result for backtest id '${backtestId}'`);
    } else {
      this.completed++;
      optimizationResult = new OptimizationResult(result, parameterSet, backtestId);
    }
    this.results.push({ backtestId, parameterSet, result, durationMs: Date.now() - startedAt });

    let reached = false;
    try {
      reached = this.strategy.pushNewResults(optimizationResult) === true;
    } catch (e) {
      this.log('Error', `LeanOptimizer.NewResult(${this.logDetails()}): strategy failed to process the result: ${e?.message ?? e}`);
    }
    if (reached || this.running.size === 0) this.triggerOnEndEvent();
    else this.processUpdate();
  }

  /** LeanOptimizer.TriggerOnEndEvent */
  triggerOnEndEvent() {
    if (this.status === 'Completed' || this.status === 'Aborted') return;
    this.setStatus('Completed');
    const result = this.strategy.solution;
    if (result) {
      const constraint = this.constraints.length ? `Constraints: (${this.constraints.join(',')})` : '';
      this.log('Trace', `LeanOptimizer.TriggerOnEndEvent(${this.logDetails()}): Optimization has ended. Result for ${this.target}: was reached using ParameterSet: (${result.parameterSet}) backtestId '${result.backtestId}'. ${constraint}`);
    } else {
      this.log('Trace', `LeanOptimizer.TriggerOnEndEvent(${this.logDetails()}): Optimization has ended. Result was not reached`);
    }
    this.cleanUp();
    this.processUpdate(true);
    this._resolveEnded?.(result);
  }

  cleanUp() {
    this.pending.length = 0;
    for (const [backtestId, entry] of this.running) {
      this.running.delete(backtestId);
      this.failed++;
      try { entry.controller.abort(); } catch {}
    }
  }

  processUpdate(force = false) {
    if (!force && this.status === 'New') return;
    const now = Date.now();
    if (force || now - this.lastUpdate > this.updateIntervalMs) {
      this.lastUpdate = now;
      this.sendUpdate();
    }
  }

  /** ConsoleLeanOptimizer.SendUpdate */
  sendUpdate() {
    if (this.status === 'Completed' || this.status === 'Aborted') return;
    const stats = this.getRuntimeStatistics();
    let message = `ConsoleLeanOptimizer.SendUpdate(): ${this.getCurrentEstimate()} ${Object.entries(stats).map(([k, v]) => `${k}:${v}`).join(', ')}`;
    const best = this.strategy.solution;
    if (best) message += `. Best id:'${best.backtestId}'. ${this.target}. Parameters (${best.parameterSet})`;
    this.log('Trace', message);
  }
}

function hms(ms) {
  const s = Math.floor(ms / 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}
