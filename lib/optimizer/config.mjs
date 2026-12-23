/**
 * Optimizer configuration: the JSON lean-cli writes to optimizations/<ts>/optimizer-config.json (format of LEAN's
 * Optimizer.Launcher/config.json) ↔ the strategy, target, constraints and parameters of a run.
 */
import { Target, Constraint } from './objectives.mjs';
import { parseOptimizationParameter, OptimizationStepParameter } from './parameters.mjs';
import { resolveStrategy, strategyTypeName } from './strategies.mjs';

export const STRATEGY_SETTINGS_TYPE = 'QuantConnect.Optimizer.Strategies.StepBaseOptimizationStrategySettings, QuantConnect.Optimizer';

/**
 * lean-cli `--strategy/--target/--target-direction/--parameter/--constraint` → optimizer config JSON
 * @param {object} o
 * @param {string} o.strategy "Grid Search" | "Euler Search"
 * @param {string} o.target statistic ("Sharpe Ratio")
 * @param {'max'|'min'} o.targetDirection
 * @param {Array<[string, string|number, string|number, string|number]>} o.parameters [name, min, max, step]
 * @param {string[]} [o.constraints] "Drawdown < 0.25"
 * @param {number} [o.maxConcurrentBacktests]
 */
export function buildOptimizerConfig({ strategy, target, targetDirection, parameters, constraints = [], maxConcurrentBacktests }) {
  const config = {
    'optimization-strategy': strategyTypeName(resolveStrategy(strategy)),
    'optimization-strategy-settings': { $type: STRATEGY_SETTINGS_TYPE, 'default-segment-amount': 10 },
    'optimization-criterion': { target: new Target(target, targetDirection).target, extremum: String(targetDirection).toLowerCase() },
    parameters: parameters.map(([name, min, max, step]) => {
      const p = new OptimizationStepParameter(name, Number(min), Number(max), Number(step));
      return { name: p.name, min: p.min, max: p.max, step: p.step };
    }),
    constraints: constraints.map((c) => Constraint.parse(c).toJSON()),
  };
  if (maxConcurrentBacktests) config['maximum-concurrent-backtests'] = maxConcurrentBacktests;
  return config;
}

/**
 * optimizer config JSON → the pieces of a run
 * @returns {{StrategyClass: Function, settings: {defaultSegmentAmount: number}, target: Target, constraints: Constraint[], parameters: Array, maximumConcurrentBacktests: number}}
 */
export function loadOptimizerConfig(config) {
  const strategyName = config['optimization-strategy'] ?? 'QuantConnect.Optimizer.Strategies.GridSearchOptimizationStrategy';
  const StrategyClass = resolveStrategy(strategyName);
  const settings = { defaultSegmentAmount: Number(config['optimization-strategy-settings']?.['default-segment-amount'] ?? 10) };
  const criterion = config['optimization-criterion'] ?? {};
  if (!criterion.target) throw new Error('The optimizer config has no optimization-criterion.target');
  const target = new Target(criterion.target, criterion.extremum ?? 'max', criterion['target-value'] ?? criterion.targetValue ?? null);
  const constraints = (config.constraints ?? []).map((c) => new Constraint(c.target, c.operator, c['target-value'] ?? c.targetValue));
  const parameters = (config.parameters ?? []).map(parseOptimizationParameter);
  if (!parameters.length) throw new Error('The optimizer config has no parameters to optimize');
  const maximumConcurrentBacktests = Number(config['maximum-concurrent-backtests'] ?? 0);
  return { StrategyClass, settings, target, constraints, parameters, maximumConcurrentBacktests };
}

/** keys lean-cli strips from a user supplied optimizer config (they belong to the launcher) */
export const LAUNCHER_KEYS = ['algorithm-type-name', 'algorithm-language', 'algorithm-location'];
