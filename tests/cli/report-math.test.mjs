/**
 * The formulas of the HTML report (lib/report/report.mjs) on hand-made equity curves, with the numbers worked out by hand:
 * the report elements of LEAN they stand for (docs/13-research-report-tools.md) had no numeric test until round 113, only the
 * rendering test of tools.test.mjs, which checks that the placeholders are filled.
 */
import { describe, test, expect } from 'vitest';
import { daily, percentChange, cumulativeReturns, underwater, worstDrawdowns, monthlyReturns, annualReturns, rollingSharpe, rollingBeta, financialFigures, kpis } from '../../lib/report/report.mjs';

const DAY = 86_400_000;
const d = (iso) => Date.parse(`${iso}T00:00:00Z`);
// five closes over three months, with a dip inside January and a fall in February
const curve = [[d('2013-12-30'), 100], [d('2013-12-31'), 110], [d('2014-01-02'), 99], [d('2014-01-31'), 121], [d('2014-02-28'), 110]];
const close = (actual, expected, digits = 9) => expect(actual).toBeCloseTo(expected, digits);

describe('report formulas (round 113)', () => {
  test('daily keeps the last value of a UTC day and sorts; percentChange and cumulativeReturns follow the curve', () => {
    const points = [[d('2014-01-02') + 15 * 3_600_000, 1], [d('2014-01-02') + 20 * 3_600_000, 2], [d('2014-01-01') + 3_600_000, 5]];
    expect(daily(points)).toEqual([[d('2014-01-01'), 5], [d('2014-01-02'), 2]]);
    const changes = percentChange(curve);
    expect(changes.map(([t]) => t)).toEqual(curve.slice(1).map(([t]) => t));
    close(changes[0][1], 0.1); close(changes[1][1], -0.1); close(changes[2][1], 22 / 99); close(changes[3][1], -11 / 121);
    const cumulative = cumulativeReturns(curve);
    expect(cumulative.map(([, v]) => Number(v.toFixed(9)))).toEqual([0, 0.1, -0.01, 0.21, 0.1]);
    expect(percentChange([[1, 0], [2, 5]])).toEqual([[2, 0]]); // a zero base is a zero change, not infinity
    expect(cumulativeReturns([])).toEqual([]);
  });

  test('underwater is equity over its running maximum less one; the worst drawdowns run from the peak to the recovery, deepest first', () => {
    const uw = underwater(curve);
    expect(uw.map(([, v]) => Number(v.toFixed(9)))).toEqual([0, 0, Number((99 / 110 - 1).toFixed(9)), 0, Number((110 / 121 - 1).toFixed(9))]);
    const worst = worstDrawdowns(curve);
    expect(worst).toHaveLength(2);
    expect(worst[0].from).toBe(d('2013-12-31')); // the peak before the dip
    expect(worst[0].to).toBe(d('2014-01-31')); // the recovery
    close(worst[0].depth, 99 / 110 - 1);
    expect(worst[1].from).toBe(d('2014-01-31'));
    expect(worst[1].to).toBe(d('2014-02-28')); // still under water at the end: the last point closes the period
    close(worst[1].depth, 110 / 121 - 1);
    expect(worstDrawdowns(curve, 1)).toHaveLength(1);
    expect(worstDrawdowns([[1, 100], [2, 101], [3, 102]])).toEqual([]);
  });

  test('monthly and annual returns chain: a month against the last point of the previous month, the first month against its own first point', () => {
    // LEAN's report measures a month from its first to its last point (TotalReturns of the group), which drops the return
    // between months; here December is 100 → 110, January 110 → 121 (not 99 → 121), February 121 → 110
    const months = monthlyReturns(curve);
    expect(Object.keys(months)).toEqual(['2013', '2014']);
    close(months[2013][12], 0.1);
    close(months[2014][1], 0.1);
    close(months[2014][2], 110 / 121 - 1);
    expect(months[2014][3]).toBeUndefined();
    const years = annualReturns(curve);
    expect(years.map((y) => y.label)).toEqual(['2013', '2014']);
    close(years[0].value, 10); // percent
    close(years[1].value, 0); // 110 at the end of 2013, 110 at the end of February
    // a single month: its own first point is the base
    expect(monthlyReturns([[d('2014-03-03'), 50], [d('2014-03-04'), 55]])[2014][3]).toBeCloseTo(0.1, 9);
  });

  test('rolling Sharpe: mean over sample standard deviation of the window, annualized; a flat window is 0; one point per window end', () => {
    const start = d('2014-01-01');
    const returns = Array.from({ length: 22 }, (_, i) => [start + i * DAY, i % 2 === 0 ? 0.01 : 0.03]);
    const out = rollingSharpe(returns, 1, 252);
    expect(out).toHaveLength(1);
    expect(out[0][0]).toBe(returns[21][0]);
    // mean 0.02, sample variance 22 · 0.01² / 21: 0.02 / (0.01 · √(22/21)) · √252
    close(out[0][1], 2 * Math.sqrt((252 * 21) / 22), 9);
    expect(rollingSharpe(Array.from({ length: 23 }, (_, i) => [start + i * DAY, 0.01]), 1)).toEqual([[start + 21 * DAY, 0], [start + 22 * DAY, 0]]);
    expect(rollingSharpe(returns.slice(0, 21), 1)).toEqual([]); // shorter than the window
  });

  test('rolling beta: covariance over the benchmark variance on the days both have, a scaled benchmark has its scale as beta', () => {
    const start = d('2014-01-01');
    const bench = Array.from({ length: 6 }, (_, i) => [start + i * DAY, [0.01, -0.02, 0.03, 0.005, -0.01, 0.02][i]]);
    const strategy = bench.map(([t, v]) => [t, 2 * v + 0.001]);
    strategy.push([start + 10 * DAY, 0.5]); // a day without a benchmark point is left out
    const out = rollingBeta(strategy, bench, 3);
    expect(out).toHaveLength(4);
    for (const [, beta] of out) close(beta, 2);
    expect(out.map(([t]) => t)).toEqual(bench.slice(2).map(([t]) => t));
    expect(rollingBeta(strategy, bench.map(([t]) => [t, 0.01]), 3).map(([, b]) => b)).toEqual([0, 0, 0, 0]); // a flat benchmark: no variance, beta 0
  });

  test('financial figures: two significant digits with K, M and B, as the capacity of LEAN\'s report (RoundToSignificantDigits(2).ToFinancialFigures())', () => {
    expect(financialFigures(1_234_567)).toBe('1.2M');
    expect(financialFigures(12_345)).toBe('12K');
    expect(financialFigures(1_500)).toBe('1.5K');
    expect(financialFigures(999)).toBe('1K'); // 999 rounds to 1000 at two significant digits, and 1000 is 1K
    expect(financialFigures(150)).toBe('150');
    expect(financialFigures(2_400_000_000)).toBe('2.4B');
    expect(financialFigures(-12_345)).toBe('-12K');
    expect(financialFigures(null)).toBe('-');
    expect(financialFigures(0)).toBe('0');
  });

  test('kpis: runtime days and CAGR from the equity curve (years = days / 365), the ratios from portfolioStatistics, trades per day over the orders\' span, markets and capacity', () => {
    const result = {
      charts: { 'Strategy Equity': { series: { Equity: { values: curve.map(([t, v]) => [t / 1000, v]) } } } },
      totalPerformance: { portfolioStatistics: { sharpeRatio: 1.2345, sortinoRatio: '2', drawdown: 0.1, drawdownRecovery: 3, portfolioTurnover: 0.456, probabilisticSharpeRatio: 0.6, informationRatio: -0.5 } },
      statistics: { 'Estimated Strategy Capacity': '$1200000.00' },
      orders: { 1: { time: '2014-01-02T14:31:00Z', securityType: 1 }, 2: { time: '2014-01-04T14:31:00Z', securityType: 'Crypto' } },
    };
    const k = kpis(result);
    expect(k.days).toBe('60');
    expect(k.cagr).toBe(`${(((110 / 100) ** (365 / 60) - 1) * 100).toFixed(1)}%`);
    expect(k.sharpe).toBe('1.23');
    expect(k.sortino).toBe('2.00');
    expect(k.drawdown).toBe('10.0%');
    expect(k.recovery).toBe('3');
    expect(k.turnover).toBe('46%');
    expect(k.psr).toBe('60.0%');
    expect(k.ir).toBe('-0.50');
    expect(k.tradesPerDay).toBe('1.0');
    expect(k.markets).toBe('Equity,Crypto');
    expect(k.capacity).toBe('1.2M');
    // without a result every cell is a dash; without the statistics, the statistics table is the fallback
    expect(kpis(null).cagr).toBe('-');
    const fallback = kpis({ charts: result.charts, statistics: { 'Sharpe Ratio': '0.5', Drawdown: '12.000%', 'Estimated Strategy Capacity': '$0' }, orders: {} });
    expect(fallback.sharpe).toBe('0.50');
    expect(fallback.drawdown).toBe('12.000%');
    expect(fallback.tradesPerDay).toBe('-');
    expect(fallback.capacity).toBe('-');
  });
});
