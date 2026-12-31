/**
 * Unit tests of the QuantConnect.Optimizer port (no engine): parameters, objectives, grid/Euler strategies and the
 * orchestration with a fake backtest runner.
 */
import { describe, test, expect } from 'vitest';
import {
  OptimizationStepParameter, StaticOptimizationParameter, parseOptimizationParameter,
  Target, Constraint, normalizeTarget, getTokenInJsonBacktest, toNormalizedDecimal,
  GridSearchOptimizationStrategy, EulerSearchOptimizationStrategy, OptimizationResult, LeanOptimizer,
  buildOptimizerConfig, loadOptimizerConfig,
} from '../../lib/optimizer/index.mjs';

const result = (stats) => ({ statistics: stats, totalPerformance: { portfolioStatistics: { sharpeRatio: Number(stats['Sharpe Ratio'] ?? 0) } } });

describe('optimization parameters', () => {
  test('grid values are exact decimals, bounds inclusive, LEAN validation messages', () => {
    expect(new OptimizationStepParameter('p', 10, 50, 5).values()).toEqual(['10', '15', '20', '25', '30', '35', '40', '45', '50']);
    expect(new OptimizationStepParameter('p', 0.1, 0.5, 0.1).values()).toEqual(['0.1', '0.2', '0.3', '0.4', '0.5']);
    expect(new OptimizationStepParameter('p', 1, 10, 4).values()).toEqual(['1', '5', '9']);
    expect(new OptimizationStepParameter('p', 3, 3, 1).values()).toEqual(['3']);
    expect(() => new OptimizationStepParameter('p', 5, 1, 1)).toThrow(/Minimum value/);
    expect(() => new OptimizationStepParameter('p', 1, 5, 0)).toThrow(/positive/);
    expect(() => new OptimizationStepParameter('p', 1, 5, 1, 2)).toThrow(/minStep/);
    expect(parseOptimizationParameter({ name: 'a', min: 1, max: 2, step: 0.5, 'min-step': 0.1 })).toMatchObject({ min: 1, max: 2, step: 0.5, minStep: 0.1 });
    expect(parseOptimizationParameter({ key: 's', value: 'x' })).toBeInstanceOf(StaticOptimizationParameter);
    expect(() => parseOptimizationParameter({ name: 'z' })).toThrow(/not currently supported/);
  });
});

describe('objectives', () => {
  test('target paths, normalization and comparison', () => {
    expect(normalizeTarget('Sharpe Ratio')).toBe('Statistics.Sharpe Ratio');
    expect(normalizeTarget("TotalPerformance.PortfolioStatistics.['SharpeRatio']")).toBe('TotalPerformance.PortfolioStatistics.SharpeRatio');
    const r = result({ 'Sharpe Ratio': '1.25', Drawdown: '12.500%', 'Total Orders': '3' });
    expect(getTokenInJsonBacktest(r, 'statistics.sharpe ratio')).toBe('1.25');
    expect(getTokenInJsonBacktest(r, 'Statistics.Missing')).toBeNull();
    expect(toNormalizedDecimal('12.500%')).toBeCloseTo(0.125);
    expect(toNormalizedDecimal('$1,000')).toBe(1000);
    const t = new Target('Sharpe Ratio', 'max', 2);
    expect(t.moveAhead(r)).toBe(true);
    expect(t.moveAhead(result({ 'Sharpe Ratio': '1.0' }))).toBe(false);
    expect(t.isComplied()).toBe(false);
    expect(t.moveAhead(result({ 'Sharpe Ratio': '2.5' }))).toBe(true);
    expect(t.isComplied()).toBe(true);
    const min = new Target('Drawdown', 'min');
    expect(min.moveAhead(r)).toBe(true);
    expect(min.moveAhead(result({ Drawdown: '20%' }))).toBe(false);
    expect(min.moveAhead(result({ Drawdown: '2%' }))).toBe(true);
  });

  test('constraints: operators, lean-cli strings, missing statistic', () => {
    const r = result({ 'Sharpe Ratio': '1.25', Drawdown: '12.500%', 'Total Orders': '3' });
    expect(Constraint.parse('Drawdown < 0.25').isMet(r)).toBe(true);
    expect(Constraint.parse('Drawdown lessOrEqual 0.1').isMet(r)).toBe(false);
    expect(Constraint.parse('Total Orders > 2').isMet(r)).toBe(true);
    expect(Constraint.parse('Total Orders == 3').isMet(r)).toBe(true);
    expect(Constraint.parse('Total Orders != 3').isMet(r)).toBe(false);
    expect(Constraint.parse('Sharpe Ratio >= 1.25').toDisplayString()).toBe('Statistics.Sharpe Ratio >= 1.25');
    expect(new Constraint('Nope', 'greater', 1).isMet(r)).toBe(false);
    expect(() => Constraint.parse('Drawdown ~ 1')).toThrow(/Invalid constraint/);
    expect(new Constraint('Drawdown', 'less', 0.2).toJSON()).toEqual({ target: 'Statistics.Drawdown', operator: 'less', 'target-value': 0.2 });
  });
});

describe('strategies', () => {
  test('grid search: whole grid at once, first parameter slowest, estimate, solution under constraints', () => {
    const s = new GridSearchOptimizationStrategy();
    const sets = [];
    s.onNewParameterSet((p) => sets.push(p));
    s.initialize(new Target('Sharpe Ratio', 'max'), [Constraint.parse('Total Orders > 1')], [new OptimizationStepParameter('a', 1, 2, 1), new OptimizationStepParameter('b', 10, 30, 10), new StaticOptimizationParameter('c', 'x')]);
    expect(s.getTotalBacktestEstimate()).toBe(6);
    s.pushNewResults(OptimizationResult.Initial);
    expect(sets.map((p) => `${p.id}:${p.toString()}`)).toEqual(['1:a:1,b:10,c:x', '2:a:1,b:20,c:x', '3:a:1,b:30,c:x', '4:a:2,b:10,c:x', '5:a:2,b:20,c:x', '6:a:2,b:30,c:x']);
    s.pushNewResults(new OptimizationResult(result({ 'Sharpe Ratio': '3', 'Total Orders': '1' }), sets[0], 'b1')); // violates the constraint
    s.pushNewResults(new OptimizationResult(result({ 'Sharpe Ratio': '1', 'Total Orders': '5' }), sets[1], 'b2'));
    s.pushNewResults(new OptimizationResult(null, sets[2], 'b3')); // failed backtest
    s.pushNewResults(new OptimizationResult(result({ 'Sharpe Ratio': '2', 'Total Orders': '5' }), sets[3], 'b4'));
    expect(s.solution.backtestId).toBe('b4');
    expect(sets.length).toBe(6); // no new sets after results
  });

  test('step is derived from the segments when missing (LEAN CalculateStep)', () => {
    const s = new GridSearchOptimizationStrategy();
    const p = new OptimizationStepParameter('a', 0, 100);
    s.initialize(new Target('Sharpe Ratio', 'max'), [], [p], { defaultSegmentAmount: 10 });
    expect(p.step).toBe(10);
    expect(p.minStep).toBe(1);
    expect(s.getTotalBacktestEstimate()).toBe(11);
  });

  test('euler search narrows around the best point until the steps reach minStep', () => {
    const s = new EulerSearchOptimizationStrategy();
    const sets = [];
    s.onNewParameterSet((p) => sets.push(p));
    s.initialize(new Target('Sharpe Ratio', 'max'), [], [new OptimizationStepParameter('x', 0, 100, 20, 1)], { defaultSegmentAmount: 4 });
    const objective = (x) => -Math.abs(x - 37); // best at 37
    s.pushNewResults(OptimizationResult.Initial);
    let rounds = 0;
    let evaluated = 0;
    while (sets.length > evaluated && rounds < 20) {
      rounds++;
      const round = sets.slice(evaluated);
      evaluated = sets.length;
      for (const p of round) s.pushNewResults(new OptimizationResult(result({ 'Sharpe Ratio': String(objective(Number(p.value.x))) }), p, `b${p.id}`));
    }
    expect(rounds).toBeGreaterThan(1);
    expect(Math.abs(Number(s.solution.parameterSet.value.x) - 37)).toBeLessThanOrEqual(0.5); // the last step is minStep = 1 around the 1.25 grid
    expect(evaluated).toBeLessThan(101); // fewer evaluations than the full unit grid
  });
});

describe('LeanOptimizer orchestration', () => {
  test('runs the grid through a bounded pool, feeds results back, ends with the best compliant backtest', async () => {
    const strategy = new GridSearchOptimizationStrategy();
    const target = new Target('Sharpe Ratio', 'max');
    strategy.initialize(target, [], [new OptimizationStepParameter('p', 1, 5, 1)]);
    let concurrent = 0;
    let maxConcurrent = 0;
    const logs = [];
    const optimizer = new LeanOptimizer({
      strategy, target, maximumConcurrentBacktests: 2, log: (level, m) => logs.push(`${level}: ${m}`), updateIntervalMs: 0,
      runBacktest: async (set) => {
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 5));
        concurrent--;
        const p = Number(set.value.p);
        if (p === 4) throw new Error('boom');
        return result({ 'Sharpe Ratio': String(-((p - 3) ** 2)) });
      },
    });
    const solution = await optimizer.start();
    expect(maxConcurrent).toBe(2);
    expect(solution.parameterSet.value.p).toBe('3');
    expect(optimizer.completed).toBe(4);
    expect(optimizer.failed).toBe(1);
    expect(optimizer.status).toBe('Completed');
    expect(logs.some((l) => /Optimization has ended\. Result for Target: Statistics\.Sharpe Ratio 'max'.*ParameterSet: \(p:3\) backtestId '[0-9a-f-]+'/.test(l))).toBe(true);
    expect(optimizer.getRuntimeStatistics()).toMatchObject({ Completed: '4', Failed: '1', Running: '0', 'In Queue': '0' });
  });

  test('a reached target value ends the optimization early and aborts the running backtests', async () => {
    const strategy = new GridSearchOptimizationStrategy();
    const target = new Target('Sharpe Ratio', 'max', 1);
    strategy.initialize(target, [], [new OptimizationStepParameter('p', 1, 10, 1)]);
    const aborted = [];
    const optimizer = new LeanOptimizer({
      strategy, target, maximumConcurrentBacktests: 3, updateIntervalMs: 0,
      runBacktest: (set, id, signal) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { aborted.push(set.value.p); reject(new Error('aborted')); });
        setTimeout(() => resolve(result({ 'Sharpe Ratio': set.value.p === '2' ? '5' : '0' })), set.value.p === '2' ? 5 : 50);
      }),
    });
    const solution = await optimizer.start();
    expect(solution.parameterSet.value.p).toBe('2');
    expect(aborted.sort()).toEqual(['1', '3']);
    expect(optimizer.completed).toBe(1);
  });

  test('config round trip (lean-cli optimizer-config.json)', () => {
    const config = buildOptimizerConfig({ strategy: 'Euler Search', target: 'Sharpe Ratio', targetDirection: 'max', parameters: [['ema-fast', '10', '50', '10']], constraints: ['Drawdown <= 0.15'] });
    expect(config['optimization-strategy']).toBe('QuantConnect.Optimizer.Strategies.EulerSearchOptimizationStrategy');
    expect(config['optimization-criterion']).toEqual({ target: 'Statistics.Sharpe Ratio', extremum: 'max' });
    expect(config.parameters).toEqual([{ name: 'ema-fast', min: 10, max: 50, step: 10 }]);
    expect(config.constraints).toEqual([{ target: 'Statistics.Drawdown', operator: 'lessOrEqual', 'target-value': 0.15 }]);
    const loaded = loadOptimizerConfig({ ...config, 'maximum-concurrent-backtests': 3 });
    expect(loaded.StrategyClass).toBe(EulerSearchOptimizationStrategy);
    expect(loaded.maximumConcurrentBacktests).toBe(3);
    expect(loaded.parameters[0]).toMatchObject({ name: 'ema-fast', step: 10 });
    expect(loaded.constraints[0].isMet(result({ Drawdown: '10%' }))).toBe(true);
  });
});

describe('audit of 2026-12-31', () => {
  test('euler search narrows by floor(segments / 2) steps on each side of the best point, as LEAN does (an odd segment count)', () => {
    const s = new EulerSearchOptimizationStrategy();
    const sets = [];
    s.onNewParameterSet((p) => sets.push(p));
    s.initialize(new Target('Sharpe Ratio', 'max'), [], [new OptimizationStepParameter('x', 0, 100, 10, 1)], { defaultSegmentAmount: 3 });
    s.pushNewResults(OptimizationResult.Initial);
    const first = sets.slice();
    for (const p of first) s.pushNewResults(new OptimizationResult(result({ 'Sharpe Ratio': p.value.x === '50' ? '1' : '0' }), p, `b${p.id}`));
    const second = sets.slice(first.length).map((p) => Number(p.value.x));
    // LEAN: newStep = 10 / 3 = 3.33, fractal = newStep * Math.Floor(3 / 2) = one step on each side of 50; the port multiplied
    // by 1.5 and searched 45.01..54.99 instead, a grid LEAN's optimizer never visits
    expect(second.length, second.join(', ')).toBe(3);
    expect(Math.min(...second)).toBeCloseTo(46.67, 5);
    expect(Math.max(...second)).toBeCloseTo(53.33, 5);
  });
});
