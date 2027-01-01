/**
 * Optimization strategies: port of QuantConnect.Optimizer.Strategies (StepBaseOptimizationStrategy, GridSearch, EulerSearch).
 *
 * The strategy receives backtest results (pushNewResults) and emits parameter sets to run (onNewParameterSet). The grid
 * search emits the whole grid at once; the Euler search runs the grid, then narrows every step parameter around the best
 * point (step / segments, down to minStep) and repeats until the steps cannot shrink any more.
 *
 * Grid order follows LEAN's Recursive(): the first parameter varies slowest, the last fastest; ids are 1-based.
 */
import { OptimizationStepParameter, StaticOptimizationParameter, ParameterSet, roundTo, decimals } from './parameters.mjs';

const SMALLEST_POSITIVE_STEP = 1e-10;

/** OptimizationResult: a finished backtest (result = parsed <id>.json, null when it failed) */
export class OptimizationResult {
  constructor(result, parameterSet, backtestId) {
    this.result = result;
    this.parameterSet = parameterSet;
    this.backtestId = backtestId;
  }

  get id() {
    return this.parameterSet?.id ?? 0;
  }

  static Initial = new OptimizationResult(null, null, null);
}

export class StepBaseOptimizationStrategy {
  constructor() {
    this.initialized = false;
    /** @type {Array<OptimizationStepParameter|StaticOptimizationParameter>} */
    this.parameters = [];
    this.target = null;
    this.constraints = [];
    /** @type {OptimizationResult|null} the best compliant result */
    this.solution = null;
    this.settings = {};
    this._i = 0;
    this._listeners = [];
  }

  /** register a listener for new parameter sets (Strategy.NewParameterSet) */
  onNewParameterSet(listener) {
    this._listeners.push(listener);
  }

  /**
   * @param {import('./objectives.mjs').Target} target
   * @param {import('./objectives.mjs').Constraint[]} constraints
   * @param {Array<OptimizationStepParameter|StaticOptimizationParameter>} parameters
   * @param {{defaultSegmentAmount?: number}} settings
   */
  initialize(target, constraints, parameters, settings = {}) {
    if (this.initialized) throw new Error(`${this.constructor.name}.initialize: can not be re-initialized.`);
    this.target = target;
    this.constraints = constraints ?? [];
    this.parameters = dedupe(parameters);
    this.settings = settings;
    for (const p of this.parameters) {
      if (p instanceof OptimizationStepParameter && p.step == null) {
        this.calculateStep(p, settings.defaultSegmentAmount ?? 10);
      }
    }
    this.initialized = true;
  }

  /** @param {OptimizationResult} result */
  pushNewResults(result) {
    throw new Error('abstract');
  }

  /** StepBaseOptimizationStrategy.GetTotalBacktestEstimate: product of the grid sizes */
  getTotalBacktestEstimate() {
    let total = 1;
    for (const p of this.parameters) total = Math.min(total * estimate(p), 2 ** 31 - 1);
    return total;
  }

  emitNewParameterSet(parameterSet) {
    for (const l of this._listeners) l(parameterSet);
  }

  /** ProcessNewResult: a result meeting every constraint moves the target ahead and becomes the solution */
  processNewResult(result) {
    if (result.id > 0 && result.result != null) {
      if (this.constraints.every((c) => c.isMet(result.result))) {
        if (this.target.moveAhead(result.result)) {
          this.solution = result;
          return this.target.isComplied();
        }
      }
    }
    return false;
  }

  /** Step: every combination of the parameter values, ids continue across rounds */
  *step(parameters) {
    for (const values of recursive([...parameters])) yield new ParameterSet(++this._i, values);
  }

  calculateStep(parameter, defaultSegmentAmount) {
    if (defaultSegmentAmount < 1) throw new Error(`Number of segments should be positive number, but specified '${defaultSegmentAmount}'`);
    if (parameter.min === parameter.max) {
      parameter.step = parameter.minStep = 1;
      return;
    }
    const scale = Math.max(decimals(parameter.min), decimals(parameter.max)) + 6;
    parameter.step = Math.max(SMALLEST_POSITIVE_STEP, roundTo(Math.abs(parameter.max - parameter.min) / defaultSegmentAmount, scale));
    parameter.minStep = Math.max(SMALLEST_POSITIVE_STEP, roundTo(parameter.step / 10, scale + 1));
  }
}

export class GridSearchOptimizationStrategy extends StepBaseOptimizationStrategy {
  pushNewResults(result) {
    if (!this.initialized) throw new Error('GridSearchOptimizationStrategy.pushNewResults: strategy has not been initialized yet.');
    if (result !== OptimizationResult.Initial && result?.result == null) return; // failed backtest: nothing to learn
    if (result.id > 0) {
      return this.processNewResult(result);
    }
    for (const parameterSet of this.step(this.parameters)) this.emitNewParameterSet(parameterSet);
    return false;
  }
}

export class EulerSearchOptimizationStrategy extends StepBaseOptimizationStrategy {
  constructor() {
    super();
    this.segmentsAmount = 4;
    this.running = new Set();
    this.roundHasResult = false;
    this.scheduling = false;
  }

  initialize(target, constraints, parameters, settings = {}) {
    if (settings.defaultSegmentAmount) this.segmentsAmount = settings.defaultSegmentAmount;
    super.initialize(target, constraints, parameters, settings);
  }

  pushNewResults(result) {
    if (!this.initialized) throw new Error('EulerSearchOptimizationStrategy.pushNewResults: strategy has not been initialized yet.');
    let reached = false;
    if (result !== OptimizationResult.Initial && result?.result == null) {
      this.running.delete(result.parameterSet?.id);
      if (this.scheduling) return false;
    } else if (result.id > 0) {
      this.running.delete(result.parameterSet.id);
      this.roundHasResult = true;
      reached = this.processNewResult(result);
    }
    if (this.running.size > 0) return reached;

    const stepParameters = this.parameters.filter((p) => p instanceof OptimizationStepParameter);
    if (this.roundHasResult && this.target.current != null && this.segmentsAmount > 1 && stepParameters.some((s) => s.step > s.minStep)) {
      // narrow the search around the current solution
      const boundaries = [];
      const best = this.solution.parameterSet.value;
      for (const p of this.parameters) {
        if (p instanceof OptimizationStepParameter && p.step > p.minStep) {
          const scale = Math.max(p.scale, decimals(p.minStep)) + 2;
          // LEAN: newStep = Math.Max(minStep, step / segments), fractal = newStep * ((decimal)segments / 2): half the segments on
          // each side of the best point, which is half the old step unless minStep clamps it (3 segments: 1.5 new steps each
          // way). The bounds are taken from the unrounded step, so that they land where LEAN's do (50 ± 5 for a step of 10)
          // and not half a rounding off (45.01); the step handed to the grid is then rounded to the port's short decimals.
          // A round 110 change floored segments / 2, citing a Math.Floor LEAN does not have (neither at the pinned commit nor
          // on master), and narrowed the search to a grid of its own; the test of that round pinned the deviation
          const rawStep = Math.max(p.minStep, p.step / this.segmentsAmount);
          const newStep = roundTo(rawStep, scale);
          const fractal = rawStep * (this.segmentsAmount / 2);
          const center = Number(best[p.name]);
          boundaries.push(new OptimizationStepParameter(p.name, roundTo(Math.max(p.min, center - fractal), scale), roundTo(Math.min(p.max, center + fractal), scale), newStep, p.minStep));
        } else boundaries.push(p);
      }
      this.parameters = boundaries;
    } else if (result !== OptimizationResult.Initial) {
      return reached;
    }
    this.roundHasResult = false;
    this.scheduling = true;
    try {
      for (const parameterSet of this.step(this.parameters)) this.emitNewParameterSet(parameterSet);
    } finally {
      this.scheduling = false;
    }
    return reached;
  }

  emitNewParameterSet(parameterSet) {
    this.running.add(parameterSet.id);
    super.emitNewParameterSet(parameterSet);
  }
}

export const STRATEGIES = {
  'QuantConnect.Optimizer.Strategies.GridSearchOptimizationStrategy': GridSearchOptimizationStrategy,
  'QuantConnect.Optimizer.Strategies.EulerSearchOptimizationStrategy': EulerSearchOptimizationStrategy,
};

/** "Grid Search" | "Euler Search" | full LEAN type name → strategy class */
export function resolveStrategy(name) {
  if (STRATEGIES[name]) return STRATEGIES[name];
  const compact = String(name ?? '').toLowerCase().replace(/[\s-]/g, '');
  if (compact === 'gridsearch' || compact === 'gridsearchoptimizationstrategy') return GridSearchOptimizationStrategy;
  if (compact === 'eulersearch' || compact === 'eulersearchoptimizationstrategy') return EulerSearchOptimizationStrategy;
  throw new Error(`Unknown optimization strategy '${name}' (expected "Grid Search" or "Euler Search")`);
}

export function strategyTypeName(cls) {
  return Object.keys(STRATEGIES).find((k) => STRATEGIES[k] === cls);
}

function estimate(parameter) {
  if (parameter instanceof StaticOptimizationParameter) return 1;
  if (!(parameter instanceof OptimizationStepParameter)) throw new Error(`Cannot estimate parameter of type ${parameter?.constructor?.name}`);
  if (parameter.step == null) throw new Error('Optimization parameter cannot be estimated due to step value is not initialized');
  if (parameter.step <= 0) throw new Error(`Optimization parameter cannot be estimated due to step value is not positive, but was ${parameter.step}`);
  return parameter.values().length;
}

/** Recursive(): the first parameter is the slowest moving one */
function* recursive(args) {
  if (args.length === 0) return;
  const [first, ...rest] = args;
  if (rest.length === 0) {
    for (const v of first.values()) yield { [first.name]: v };
    return;
  }
  for (const v of first.values()) {
    for (const inner of recursive(rest)) yield { ...inner, [first.name]: v };
  }
}

/** HashSet<OptimizationParameter> semantics: parameters are unique by name (the first wins) */
function dedupe(parameters) {
  const seen = new Map();
  for (const p of parameters ?? []) if (!seen.has(p.name)) seen.set(p.name, p);
  return [...seen.values()];
}
