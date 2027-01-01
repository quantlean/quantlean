/**
 * What the HTML report reads out of a LEAN result file (lib/report/report.mjs): the equity points in every shape a result
 * carries them, the wrapped result files lean-cli writes, the returns per trade, the asset allocation, the margin and the
 * exposure series. Pinned on hand-made results (round 113).
 */
import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadResult, equityPoints, seriesPoints, chartSeriesNames, returnsPerTrade, assetAllocation, marginUsed, exposureSeries } from '../../lib/report/report.mjs';

const S = 1_381_152_600; // 2013-10-07 13:30:00 UTC in seconds

describe('report extractors (round 113)', () => {
  test('equityPoints reads [time, value] pairs, candles (the close), {x, y} and {time, close} objects, PascalCase keys, skips non-finite values and sorts by time', () => {
    const result = {
      Charts: { 'Strategy Equity': { Series: { Equity: { Values: [
        [S + 60, 101],
        [S, 100],
        [S + 120, 100, 103, 99, 102], // a candle: open, high, low, close
        { x: S + 180, y: 104 },
        { time: S + 240, close: 105 },
        { Time: S + 300, Close: 106 },
        [S + 360, null],
        [S + 420, NaN],
        'junk',
      ] } } } },
    };
    expect(equityPoints(result)).toEqual([[S * 1000, 100], [(S + 60) * 1000, 101], [(S + 120) * 1000, 102], [(S + 180) * 1000, 104], [(S + 240) * 1000, 105], [(S + 300) * 1000, 106]]);
    expect(equityPoints(result, 'Benchmark', 'Benchmark')).toEqual([]);
    expect(equityPoints({})).toEqual([]);
    expect(seriesPoints(result, 'Strategy Equity', 'Equity')).toHaveLength(6);
    expect(chartSeriesNames(result, 'Strategy Equity')).toEqual(['Equity']);
    expect(chartSeriesNames(result, 'Nothing')).toEqual([]);
  });

  test('loadResult takes the result object as lean-cli writes it, and a wrapped packet (results / oResults)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-report-'));
    const plain = { charts: { 'Strategy Equity': { series: {} } }, statistics: { a: '1' } };
    fs.writeFileSync(path.join(dir, 'plain.json'), JSON.stringify(plain));
    fs.writeFileSync(path.join(dir, 'wrapped.json'), JSON.stringify({ results: plain }));
    fs.writeFileSync(path.join(dir, 'o.json'), JSON.stringify({ oResults: plain }));
    fs.writeFileSync(path.join(dir, 'pascal.json'), JSON.stringify({ Charts: {}, Statistics: {} }));
    expect(loadResult(path.join(dir, 'plain.json'))).toEqual(plain);
    expect(loadResult(path.join(dir, 'wrapped.json'))).toEqual(plain);
    expect(loadResult(path.join(dir, 'o.json'))).toEqual(plain);
    expect(loadResult(path.join(dir, 'pascal.json'))).toEqual({ Charts: {}, Statistics: {} });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('returnsPerTrade: (exit - entry) / entry with the sign of the direction (Long as 0 or "Long"), a trade with an entry price of 0 is skipped', () => {
    const result = { totalPerformance: { closedTrades: [
      { entryPrice: 100, exitPrice: 110, direction: 0 },
      { entryPrice: 100, exitPrice: 110, direction: 'Long' },
      { entryPrice: 100, exitPrice: 90, direction: 1 },
      { entryPrice: 100, exitPrice: 90, direction: 'Short' },
      { EntryPrice: '200', ExitPrice: '210', Direction: 'Long' },
      { entryPrice: 0, exitPrice: 5, direction: 0 },
    ] } };
    const r = returnsPerTrade(result);
    expect(r).toHaveLength(5);
    expect(r[0]).toBeCloseTo(0.1, 12);
    expect(r[1]).toBeCloseTo(0.1, 12);
    expect(r[2]).toBeCloseTo(0.1, 12); // a short that exits lower gains
    expect(r[3]).toBeCloseTo(0.1, 12);
    expect(r[4]).toBeCloseTo(0.05, 12);
    expect(returnsPerTrade({})).toEqual([]);
  });

  test('assetAllocation sums the absolute traded volume per symbol of the "Assets Sales Volume" chart, and falls back to the orders\' absolute values when the chart is empty', () => {
    const chart = { charts: { 'Assets Sales Volume': { series: { SPY: { values: [[S, 100], [S + 60, -50]] }, IBM: { values: [[S, 25]] } } } } };
    expect(assetAllocation(chart)).toEqual([{ label: 'SPY', value: 150 }, { label: 'IBM', value: 25 }]);
    const orders = { charts: { 'Assets Sales Volume': { series: { SPY: { values: [[S, 0]] } } } }, orders: { 1: { symbol: { value: 'SPY' }, value: '1000' }, 2: { symbol: { value: 'SPY' }, value: -400 }, 3: { symbol: 'IBM', value: 20 } } };
    expect(assetAllocation(orders)).toEqual([{ label: 'SPY', value: 1400 }, { label: 'IBM', value: 20 }]);
    expect(assetAllocation({})).toEqual([]);
  });

  test('marginUsed adds the "Portfolio Margin" series point by point, sorted by time; exposureSeries keeps every series with the short ones in the negative colour', () => {
    const result = { charts: {
      'Portfolio Margin': { series: { SPY: { values: [[S, 10], [S + 60, 20]] }, IBM: { values: [[S + 60, 5], [S + 120, 7]] } } },
      Exposure: { series: { 'Equity - Long Ratio': { values: [[S, 1]] }, 'Equity - Short Ratio': { values: [[S, -0.5]] } } },
    } };
    expect(marginUsed(result)).toEqual([[S * 1000, 10], [(S + 60) * 1000, 25], [(S + 120) * 1000, 7]]);
    const exposure = exposureSeries(result);
    expect(exposure.map((s) => s.name)).toEqual(['Equity - Long Ratio', 'Equity - Short Ratio']);
    expect(exposure[1].color).not.toBe(exposure[0].color);
    expect(exposure[1].points).toEqual([[S * 1000, -0.5]]);
    expect(exposure.every((s) => s.area)).toBe(true);
    expect(marginUsed({})).toEqual([]);
    expect(exposureSeries({})).toEqual([]);
  });
});
