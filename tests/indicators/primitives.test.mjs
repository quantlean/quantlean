/**
 * The indicator primitives a strategy uses by hand, driven from JavaScript: IndicatorDataPoint, RollingWindow, the behaviour of
 * IndicatorBase (duplicates, time running backwards, previous, history, a different data type), IndicatorExtensions, a
 * CompositeIndicator with a JavaScript composer, FilteredIdentity with a JavaScript filter, the option Greeks, and the
 * indicators LEAN tests with inline numbers rather than a data file (Sum, Delay, Identity, Momentum, MeanAbsoluteDeviation,
 * Momersion, LeastSquaresMovingAverage, RegressionChannel, SimpleMovingAverage, ExponentialMovingAverage, StandardDeviation,
 * LinearWeightedMovingAverage, IntradayVwap, NewHighsNewLows), each a port of the test in Tests/Indicators/<Name>Tests.cs.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, expectDefaultState, isMinValue, dateTime, addDays, addSeconds } from './helpers.mjs';

const lx = await lean();
const { L, bridge, equity, logs } = lx;
const spy = equity('SPY');
const today = dateTime(2024, 1, 2);
/** TestHelper.GetDataStream: points at consecutive seconds with the value of their index */
const dataStream = (count, value = (i) => i) => Array.from({ length: count }, (_, i) => new L.IndicatorDataPoint(addSeconds(today, i), value(i)));
const round = (x, digits) => Number(x.toFixed(digits));

afterEach(() => { bridge.collect({ force: true }); });

describe('IndicatorDataPoint', () => {
  test('a point from a time and a value, and from a symbol, a time and a value', () => {
    const time = dateTime(2020, 1, 1, 9, 30);
    const point = new L.IndicatorDataPoint(time, 5);
    expect(point.value).toBe(5);
    expect(point.time.getTime()).toBe(time.getTime());
    expect(point.endTime.getTime()).toBe(time.getTime());
    expect(point.symbol.value).toBe('');
    const withSymbol = new L.IndicatorDataPoint(spy, time, 7.5);
    expect(withSymbol.symbol.value).toBe('SPY');
    expect(withSymbol.symbol.equals(spy)).toBe(true);
    expect(withSymbol.value).toBe(7.5);
    expect(withSymbol.price).toBe(7.5);
    expect(String(withSymbol)).toContain('7.5');
    // value is writable, as it is in LEAN
    withSymbol.value = 8;
    expect(withSymbol.value).toBe(8);
  });
  test('IndicatorTests.PreviousValueIsNotNullAtStart: Current and Previous of a new indicator are the default point', () => {
    const identity = new L.Identity('Test indicator');
    for (const point of [identity.current, identity.previous]) {
      expect(point).not.toBeNull();
      expect(point.value).toBe(0);
      expect(isMinValue(point.time)).toBe(true);
    }
  });
});

describe('RollingWindow', () => {
  test('RollingWindowTests.AddsData: count, samples, size and readiness as items come in', () => {
    const window = new L.RollingWindow(2);
    expect([window.count, window.samples, window.size, window.isReady]).toEqual([0, 0, 2, false]);
    window.add(1);
    expect([window.count, window.samples, window.size, window.isReady]).toEqual([1, 1, 2, false]);
    window.add(2);
    expect([window.count, window.samples, window.size, window.isReady]).toEqual([2, 2, 2, true]);
  });
  test('RollingWindowTests.OldDataFallsOffBackOfWindow: MostRecentlyRemoved throws until something fell off', () => {
    const window = new L.RollingWindow(1);
    window.add(0);
    expect(() => window.mostRecentlyRemoved).toThrow(/No items have been removed yet/);
    expect(window.count).toBe(1);
    expect(window.isReady).toBe(true);
    window.add(1);
    expect(window.mostRecentlyRemoved).toBe(0);
    expect(window.count).toBe(1);
  });
  test('RollingWindowTests.IndexingBasedOnReverseInsertedOrder: [0] is the newest', () => {
    const window = new L.RollingWindow(3);
    window.add(0);
    expect(window[0]).toBe(0);
    window.add(1);
    expect([window[0], window[1]]).toEqual([1, 0]);
    window.add(2);
    expect([window[0], window[1], window[2]]).toEqual([2, 1, 0]);
    window.add(3);
    expect(window.count).toBe(3);
    expect([window[0], window[1], window[2]]).toEqual([3, 2, 1]);
  });
  test('RollingWindowTests.EnumeratesAsExpected: iteration runs from the newest to the oldest', () => {
    const window = new L.RollingWindow(3);
    for (const v of [0, 1, 2]) window.add(v);
    // a window of numbers enumerates as numbers (the bridge hands a numeric sequence over as a typed array)
    expect(Array.from(window, Number)).toEqual([2, 1, 0]);
    window.add(3);
    expect(Array.from(window, Number)).toEqual([3, 2, 1]);
    expect(Array.from(window.toArray(), Number)).toEqual([3, 2, 1]);
  });
  test('RollingWindowTests.RollingWindowSupportsNegativeIndices: [-1] is the oldest', () => {
    const window = new L.RollingWindow(5);
    window.add(7);
    window.add(-2);
    expect(window[-1]).toBe(7);
    expect(window[0]).toBe(-2);
    expect(window.count).toBe(2);
    expect(window.isReady).toBe(false);
    for (const v of [5, 1, 4]) window.add(v);
    expect(window.isReady).toBe(true);
    expect(window[-1]).toBe(window[window.count - 1]);
    for (let i = 0; i < window.count; i++) expect(window[~i]).toBe(window[window.count - 1 - i]);
  });
  test('RollingWindowTests.ResetsProperly, and a window of bars holds bars', () => {
    const window = new L.RollingWindow(3);
    for (const v of [0, 1, 2]) window.add(v);
    window.reset();
    expect([window.count, window.samples, window.isReady]).toEqual([0, 0, false]);
    const bars = new L.RollingWindow(2);
    bars.add(new L.TradeBar(today, spy, 1, 2, 0.5, 1.5, 100));
    bars.add(new L.TradeBar(addDays(today, 1), spy, 2, 3, 1.5, 2.5, 200));
    expect(bars[0].close).toBe(2.5);
    expect(bars[1].close).toBe(1.5);
    expect(bars[0].symbol.value).toBe('SPY');
  });
  test('RollingWindowTests.HistoryWindowResizingUpKeepsCurrentValues: Size is writable', () => {
    const window = new L.RollingWindow(2);
    for (const v of [1, 2]) window.add(v);
    window.size = 4;
    expect(window.size).toBe(4);
    expect([window[0], window[1]]).toEqual([2, 1]);
    expect(window.isReady).toBe(false);
    for (const v of [3, 4]) window.add(v);
    expect(Array.from(window, Number)).toEqual([4, 3, 2, 1]);
  });
});

describe('IndicatorBase behaviour (IndicatorTests)', () => {
  test('UpdatesProperly: a new indicator is at the default point and takes points in time order', () => {
    const target = new L.Identity('target');
    expect(isMinValue(target.current.time)).toBe(true);
    expect(target.current.value).toBe(0);
    const time = dateTime(2023, 6, 12, 9);
    expect(target.update(new L.IndicatorDataPoint(time, 1))).toBe(true);
    expect(target.current.value).toBe(1);
    target.update(new L.IndicatorDataPoint(new Date(time.getTime() + 1), 2));
    expect(target.current.value).toBe(2);
    expect(target.samples).toBe(2);
  });
  test('PassesOnDuplicateTimes: the same point twice is one sample', () => {
    const target = new L.Identity('target');
    const data = new L.IndicatorDataPoint(today, 1);
    target.update(data);
    expect(target.current.value).toBe(1);
    target.update(data);
    expect(target.current.value).toBe(1);
    expect(target.samples).toBe(1);
  });
  test('a forward only indicator: an input older than the last is ignored and logged once', () => {
    const target = new L.Identity('backwards');
    target.update(addDays(today, 2), 2);
    expect(target.update(addDays(today, 1), 1)).toBe(true); // returns IsReady, the value stays
    expect(target.current.value).toBe(2);
    expect(target.samples).toBe(1);
    expect(logs.some((l) => /forward only indicator: backwards/.test(l))).toBe(true);
  });
  test('CanAccessCurrentAndPreviousState: Current, Previous, [0], [1] and the iteration of the history window', () => {
    const indicator = new L.Identity('Test indicator');
    indicator.window.size = 10;
    const reference = dateTime(2023, 6, 12, 9);
    for (let i = 0; i < 10; i++) indicator.update(new Date(reference.getTime() + i * 60_000), i);
    expect(indicator.current.value).toBe(9);
    expect(indicator[0].value).toBe(9);
    expect(indicator.previous.value).toBe(8);
    expect(indicator[1].value).toBe(8);
    expect([...indicator].map((p) => p.value)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(indicator.window.count).toBe(10);
  });
  test('ShouldNotThrowOnDifferentDataType and IndicatorShouldRetainSymbolWhenUpdatedWithDifferentDataType: a Tick into a point indicator', () => {
    const target = new L.Identity('target');
    expect(() => target.update(new L.Tick())).not.toThrow();
    const tick = new L.Tick(dateTime(2020, 1, 1), spy, 1, 1);
    target.update(tick);
    expect(target.current.symbol.equals(spy)).toBe(true);
    expect(target.current.value).toBe(1);
  });
  test('an indicator reads as a number, compares, and prints its name and value', () => {
    const sma = new L.SimpleMovingAverage('mine', 2);
    sma.update(today, 2);
    sma.update(addDays(today, 1), 4);
    expect(sma.name).toBe('mine');
    expect(String(sma)).toBe('3.0'); // LEAN's ToString is the value
    expect(sma.toDetailedString()).toBe('mine - 3.0');
    const lower = new L.SimpleMovingAverage('lower', 1);
    lower.update(today, 1);
    expect(sma.compareTo(lower)).toBeGreaterThan(0); // IComparable over indicators (a bare number is refused by LEAN: "Object must be of type ...")
    expect(lower.compareTo(sma)).toBeLessThan(0);
    expect(sma.equals(sma)).toBe(true);
    expect(sma.period).toBe(2);
    expect(sma.warmUpPeriod).toBe(2);
    expect(sma.consolidators.count).toBe(0);
  });
});

describe('indicators LEAN tests with inline numbers', () => {
  test('SumTests: the sum of the last two of 1, 2, 3 is 5; reset and a new value', () => {
    const sum = new L.Sum(2);
    for (const i of [1, 2, 3]) sum.update(addDays(today, i), i);
    expect(sum.current.value).toBe(5);
    expect(sum.isReady).toBe(true);
    sum.reset();
    expectDefaultState(sum, 'Sum');
    sum.update(today, 1);
    expect(sum.current.value).toBe(1);
  });
  test('DelayTests: a zero period is refused, a delay of one repeats the first value, period + 2 updates to the first non-initial point', () => {
    expect(() => new L.Delay(0)).toThrow(/period/i);
    const delay = new L.Delay(1);
    delay.update(new L.IndicatorDataPoint(today, 1));
    expect(delay.current.value).toBe(1);
    delay.update(new L.IndicatorDataPoint(addSeconds(today, 1), 2));
    expect(delay.current.value).toBe(1);
    delay.update(new L.IndicatorDataPoint(addSeconds(today, 2), 2));
    expect(delay.current.value).toBe(2);
    for (let period = 1; period < 11; period++) {
      const d = new L.Delay(period);
      for (let i = 0; i < period + 2; i++) {
        expect(d.current.value, `Delay(${period}) before update ${i}`).toBe(0);
        d.update(new L.IndicatorDataPoint(addSeconds(today, i), i));
      }
      expect(d.current.value, `Delay(${period})`).toBe(1);
    }
    const warm = new L.Delay(20);
    for (let i = 0; i < warm.warmUpPeriod; i++) { warm.update(dataStream(21)[i]); expect(warm.isReady).toBe(i === warm.warmUpPeriod - 1); }
  });
  test('IdentityTests: ready after one value, the value itself, reset', () => {
    const identity = new L.Identity('test');
    expect(identity.isReady).toBe(false);
    identity.update(new L.IndicatorDataPoint(today, 1));
    expect(identity.isReady).toBe(true);
    expect(identity.current.value).toBe(1);
    identity.update(dataStream(2)[1]);
    expect(identity.samples).toBe(2);
    identity.reset();
    expect(identity.isReady).toBe(false);
    expect(identity.samples).toBe(0);
  });
  test('MomentumTests: the momentum of a linear series is the index until the window is full', () => {
    const mom = new L.Momentum(5);
    for (const data of dataStream(5)) { mom.update(data); expect(mom.current.value).toBe(data.value); }
    for (const data of dataStream(6)) mom.update(data);
    expect(mom.isReady).toBe(true);
    expect(mom.samples).toBeGreaterThan(mom.period);
    mom.reset();
    expectDefaultState(mom, 'Momentum');
  });
  test('MeanAbsoluteDeviationTests.ComputesCorrectly', () => {
    const mad = new L.MeanAbsoluteDeviation(3);
    const reference = dateTime(2000, 1, 1);
    const expected = [[1, 0], [-1, 1], [1, 0.888888888888889], [-2, 1.111111111111111], [3, 1.777777777777778]];
    expected.forEach(([value, mean], i) => { mad.update(addDays(reference, i + 1), value); expect(mad.current.value).toBeCloseTo(mean, 12); });
    mad.reset();
    expectDefaultState(mad, 'MeanAbsoluteDeviation');
    expectDefaultState(mad.mean, 'SimpleMovingAverage', 'MeanAbsoluteDeviation.Mean');
  });
  const prices = [125.99, 125.91, 125.75, 125.62, 125.54, 125.45, 125.47, 125.4, 125.43, 125.45, 125.42, 125.36, 125.23, 125.32, 125.26, 125.31, 125.41, 125.5, 125.51, 125.41, 125.54, 125.51, 125.61, 125.43, 125.42, 125.42, 125.46, 125.43, 125.4, 125.35, 125.3, 125.28, 125.21, 125.37, 125.32, 125.34, 125.37, 125.26, 125.28, 125.16];
  test('MomersionTests.ComputesCorrectly: with a minimum period and with the full period only', () => {
    const expectedMinPeriod = [50, 50, 50, 50, 50, 50, 50, 50, 57.14, 62.5, 55.56, 60, 63.64, 58.33, 53.85, 50, 53.33, 56.25, 58.82, 55.56, 52.63, 50, 45, 40, 40, 36.84, 38.89, 38.89, 44.44, 44.44];
    const expectedFullPeriod = [50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 60, 50, 40, 30, 40, 50, 60, 50, 50, 40, 30, 30, 40, 44.44, 37.5, 25, 25, 37.5];
    const run = (momersion, expected) => {
      const actual = [];
      for (let i = 0; i < 30; i++) { momersion.update(new Date(today.getTime() + i * 60_000), prices[i]); actual.push(round(momersion.current.value, 2)); }
      expect(actual).toEqual(expected);
      expect(momersion.isReady).toBe(true);
      momersion.reset();
      expectDefaultState(momersion, 'Momersion');
    };
    run(new L.Momersion(7, 20), expectedMinPeriod);
    run(new L.Momersion(null, 10), expectedFullPeriod);
    run(new L.Momersion(10), expectedFullPeriod);
  });
  const lsmaExpected = [125.99, 125.91, 125.75, 125.62, 125.54, 125.45, 125.47, 125.4, 125.43, 125.45, 125.42, 125.36, 125.23, 125.32, 125.26, 125.31, 125.41, 125.5, 125.51, 125.2679, 125.328, 125.381, 125.4423, 125.4591, 125.4689, 125.4713, 125.4836, 125.4834, 125.4803, 125.4703, 125.4494, 125.4206, 125.3669, 125.3521, 125.3214, 125.2986, 125.2909, 125.2723, 125.2619, 125.2224];
  test('LeastSquaresMovingAverageTests: forty AAPL minute prices against the Python reference, to four decimals', () => {
    const lsma = new L.LeastSquaresMovingAverage(20);
    const actual = prices.map((p, i) => { lsma.update(new Date(today.getTime() + i * 60_000), p); return round(lsma.current.value, 4); });
    expect(actual).toEqual(lsmaExpected);
    expect(lsma.intercept.isReady).toBe(true);
    expect(lsma.slope.isReady).toBe(true);
    lsma.reset();
    expectDefaultState(lsma, 'LeastSquaresMovingAverage');
  });
  test('RegressionChannelTests.ComputesCorrectly: the regression line of the same prices, the channels two deviations away', () => {
    const channel = new L.RegressionChannel(20, 2);
    const std = new L.StandardDeviation(20);
    const actual = prices.map((p, i) => { channel.update(new Date(today.getTime() + i * 60_000), p); std.update(today, p); return round(channel.current.value, 4); });
    expect(actual).toEqual(lsmaExpected);
    expect(channel.upperChannel.current.value).toBeCloseTo(channel.current.value + 2 * std.current.value, 9);
    expect(channel.lowerChannel.current.value).toBeCloseTo(channel.current.value - 2 * std.current.value, 9);
    expect(() => new L.RegressionChannel(1, 2)).toThrow();
  });
  test('SimpleMovingAverageTests.SmaComputesCorrectly: the average of the last four of 1, 10, 100, 1000, 10000, 1234, 56789', () => {
    const sma = new L.SimpleMovingAverage(4);
    const data = [1, 10, 100, 1000, 10000, 1234, 56789];
    const seen = [];
    data.forEach((datum, i) => {
      seen.push(datum);
      sma.update(new L.IndicatorDataPoint(addSeconds(today, i), datum));
      const window = seen.slice(-4);
      expect(sma.current.value).toBeCloseTo(window.reduce((a, b) => a + b, 0) / window.length, 9);
    });
    expect(sma.rollingSum.current.value).toBe(1000 + 10000 + 1234 + 56789);
  });
  test('ExponentialMovingAverageTests.EmaComputesCorrectly: a simple average to seed, then the exponential recurrence', () => {
    const period = 4;
    const values = [1, 10, 100, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000];
    const factor = 2 / (1 + period);
    const ema = new L.ExponentialMovingAverage(period);
    let expected = 0;
    values.forEach((v, i) => {
      ema.update(new L.IndicatorDataPoint(addSeconds(today, i), v));
      if (i === period - 1) expected = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
      if (i >= period) expected = v * factor + (1 - factor) * expected;
      expect(ema.current.value, `index ${i}`).toBeCloseTo(expected, 9);
    });
  });
  test('StandardDeviationTests.ComputesCorrectly (the population deviation)', () => {
    const std = new L.StandardDeviation(3);
    const reference = dateTime(2000, 1, 1);
    [[1, 0], [-1, 1], [1, 0.942809041582063], [-2, 1.24721912892465], [3, 2.05480466765633]].forEach(([value, expected], i) => {
      std.update(addDays(reference, i + 1), value);
      expect(std.current.value).toBeCloseTo(expected, 12);
    });
  });
  test('LinearWeightedMovingAverageTests.ComputesCorrectly for periods one to five', () => {
    const values = [77, 79, 79, 81, 83];
    for (let period = 1; period <= 5; period++) {
      const weights = Array.from({ length: period }, (_, i) => i + 1);
      const expected = weights.reduce((a, w) => a + w * values[w - 1], 0) / weights.reduce((a, b) => a + b, 0);
      const lwma = new L.LinearWeightedMovingAverage(period);
      for (let i = 0; i < period; i++) { lwma.update(addSeconds(today, i), values[i]); expect(lwma.isReady).toBe(i === period - 1); }
      expect(lwma.current.value).toBeCloseTo(expected, 12);
    }
  });
  test('IntradayVwapTests: a session of three bars, the same values after reset, no volume carried across a reset', () => {
    const session = (day) => [[10, 100, 102, 99, 101, 100], [11, 101, 104, 100, 103, 300], [12, 103, 106, 102, 105, 200]].map(([h, o, hi, lo, c, v]) => new L.TradeBar(new Date(day.getTime() + h * 3_600_000), spy, o, hi, lo, c, v));
    const bars = session(dateTime(2024, 1, 2));
    const vwap = new L.IntradayVwap('VWAP');
    const expected = bars.map((bar) => { vwap.update(bar); return vwap.current.value; });
    expect(vwap.isReady).toBe(true);
    // the typical price weighted by volume: (102+99+101)/3 = 100.666.. for the first bar alone
    expect(expected[0]).toBeCloseTo((102 + 99 + 101) / 3, 9);
    vwap.reset();
    expectDefaultState(vwap, 'IntradayVwap');
    bars.forEach((bar, i) => { vwap.update(bar); expect(vwap.current.value).toBe(expected[i]); });
    vwap.reset();
    vwap.update(bars[0]);
    const fresh = new L.IntradayVwap('VWAP');
    fresh.update(bars[0]);
    expect(vwap.current.value).toBe(fresh.current.value);
  });
  test('NewHighsNewLowsDifferenceTests.ShouldIgnoreRemovedStocks: three stocks tracked, new lows counted, a removed stock ignored', () => {
    const [aapl, ibm, goog] = ['AAPL', 'IBM', 'GOOG'].map(equity);
    const indicator = new L.NewHighsNewLows('test_name', 2);
    for (const s of [aapl, ibm, goog]) indicator.add(s);
    const bar = (symbol, minute, high, low) => { const b = new L.TradeBar(); b.symbol = symbol; b.high = high; b.low = low; b.time = new Date(today.getTime() + minute * 60_000); return b; };
    const round1 = () => { for (const s of [aapl, ibm, goog]) indicator.update(bar(s, 1, 1, 1)); for (const s of [aapl, ibm, goog]) indicator.update(bar(s, 2, 1, 0.9)); };
    round1();
    expect(indicator.difference.current.value).toBe(0); // not ready yet
    indicator.update(bar(aapl, 3, 1, 0.5));
    indicator.update(bar(ibm, 3, 1, 0.3));
    indicator.update(bar(goog, 3, 1, 0.2));
    expect(indicator.difference.current.value).toBe(-3);
    indicator.reset();
    indicator.remove(goog);
    round1();
    expect(indicator.difference.current.value).toBe(0);
    indicator.update(bar(aapl, 3, 1, 0.5));
    indicator.update(bar(ibm, 3, 1, 0.3));
    indicator.update(bar(goog, 3, 1, 0.2)); // ignored
    expect(indicator.difference.current.value).toBe(-2);
  });
});

describe('IndicatorExtensions', () => {
  test('PipesDataUsingOfFromFirstToSecond: a delay of a moving average', () => {
    const first = new L.SimpleMovingAverage(2);
    const second = new L.Delay(1);
    const piped = L.IndicatorExtensions.of(second, first);
    expect(piped).toBe(second);
    first.update(new L.IndicatorDataPoint(today, 1));
    expect(first.isReady).toBe(false);
    expect(second.current.value).toBe(0);
    first.update(new L.IndicatorDataPoint(today, 2));
    expect(first.isReady).toBe(true);
    expect(second.isReady).toBe(false);
    expect(second.current.value).toBe(1.5);
    first.update(new L.IndicatorDataPoint(today, 3));
    expect(second.isReady).toBe(true);
    expect(second.current.value).toBe(1.5);
    first.update(new L.IndicatorDataPoint(today, 4));
    expect(second.current.value).toBe(2.5);
  });
  test('PipesDataFirstWeightedBySecond', () => {
    const period = 4;
    const value = new L.Identity('Value');
    const weight = new L.Identity('Weight');
    const third = L.IndicatorExtensions.weightedBy(value, weight, period);
    const data = Array.from({ length: 10 }, (_, i) => i + 1);
    const window = data.slice(-period);
    const expected = window.reduce((a, x) => a + 2 * x * x, 0) / window.reduce((a, x) => a + x, 0);
    for (const item of data) { value.update(new L.IndicatorDataPoint(today, 2 * item)); weight.update(new L.IndicatorDataPoint(today, item)); }
    expect(third.current.value).toBeCloseTo(expected, 12);
  });
  test('NewDataPushesToDerivedIndicators: the Updated event of one indicator feeds another', () => {
    const identity = new L.Identity('identity');
    const sma = new L.SimpleMovingAverage(3);
    identity.updated.add((sender, consolidated) => { sma.update(consolidated); });
    identity.update(today, 1);
    identity.update(today, 2);
    expect(sma.isReady).toBe(false);
    identity.update(today, 3);
    expect(sma.isReady).toBe(true);
    expect(sma.current.value).toBe(2);
  });
  test('Plus, Minus, Times, Over with an indicator: the composite updates when both sides have', () => {
    const cases = [
      ['plus', [2, 2, 2, 7]], ['minus', [0, 0, 0, -1]], ['times', [1, 1, 1, 12]], ['over', [1, 1, 1, 0.75]],
    ];
    for (const [op, expected] of cases) {
      const left = new L.Identity('left');
      const right = new L.Identity('right');
      const composite = L.IndicatorExtensions[op](left, right);
      left.update(today, 1);
      right.update(today, 1);
      expect(composite.current.value, `${op} 1`).toBe(expected[0]);
      left.update(today, 2);
      expect(composite.current.value, `${op} 2`).toBe(expected[1]);
      left.update(today, 3);
      expect(composite.current.value, `${op} 3`).toBe(expected[2]);
      right.update(today, 4);
      expect(composite.current.value, `${op} 4`).toBe(expected[3]);
      expect(composite.left).toBeDefined();
      expect(composite.right).toBeDefined();
    }
  });
  test('Plus, Minus, Times, Over with a constant', () => {
    const run = (op, constant, inputs, expected) => {
      const left = new L.Identity('left');
      const composite = L.IndicatorExtensions[op](left, constant);
      inputs.forEach((v, i) => { left.update(today, v); expect(composite.current.value, `${op} ${constant} at ${i}`).toBe(expected[i]); });
    };
    run('plus', 5, [1, 2], [6, 7]);
    run('minus', 1, [1, 2], [0, 1]);
    run('times', 10, [1, 2], [10, 20]);
    run('over', 2, [2, 4], [1, 2]);
  });
  test('OverHandlesDivideByZero: the quotient stays where it was and does not throw', () => {
    const left = new L.Identity('left');
    const right = new L.Identity('right');
    const composite = L.IndicatorExtensions.over(left, right);
    left.update(today, 1);
    right.update(today, 1);
    expect(composite.current.value).toBe(1);
    left.update(today, 5);
    expect(() => right.update(today, 0)).not.toThrow();
    expect(composite.current.value).toBe(1);
    expect(composite.isReady).toBe(true);
  });
  test('MultiChain: SMA, EMA, MAX and MIN of an identity, and Update with a time and a value', () => {
    const identity = new L.Identity('identity');
    const sma = L.IndicatorExtensions.sma(identity, 2);
    const ema = L.IndicatorExtensions.ema(identity, 2);
    const max = L.IndicatorExtensions.max(identity, 2);
    const min = L.IndicatorExtensions.min(identity, 2);
    L.IndicatorExtensions.update(identity, today, 1);
    L.IndicatorExtensions.update(identity, addSeconds(today, 1), 3);
    expect(sma.current.value).toBe(2);
    expect(ema.current.value).toBe(2);
    expect(max.current.value).toBe(3);
    expect(min.current.value).toBe(1);
    expect(sma.constructor.name).toBe('SimpleMovingAverage');
    expect(max.constructor.name).toBe('Maximum');
  });
});

describe('CompositeIndicator with a JavaScript composer', () => {
  const compose = (left, right, fn) => new L.CompositeIndicator(left, right, (l, r) => new L.IndicatorResult(fn(l, r)));
  test('CompositeIsReadyWhenBothAre', () => {
    const left = new L.Delay(1);
    const right = new L.Delay(2);
    const composite = compose(left, right, (l, r) => l.current.value + r.current.value);
    const step = (i, v) => { left.update(addSeconds(today, i), v); right.update(addSeconds(today, i), v); };
    step(0, 1);
    expect([composite.isReady, composite.left.isReady, composite.right.isReady]).toEqual([false, false, false]);
    step(1, 2);
    expect([composite.isReady, composite.left.isReady, composite.right.isReady]).toEqual([false, true, false]);
    step(2, 3);
    expect([composite.isReady, composite.left.isReady, composite.right.isReady]).toEqual([true, true, true]);
    step(3, 4);
    expect(composite.isReady).toBe(true);
  });
  test('CallsDelegateCorrectly: the composer sees the two indicators and its result is the value', () => {
    const left = new L.Identity('left');
    const right = new L.Identity('right');
    const seen = [];
    const composite = compose(left, right, (l, r) => { seen.push([l.name, r.name]); return l.current.value + r.current.value; });
    left.update(today, 1);
    right.update(today, 1);
    expect(composite.current.value).toBe(2);
    expect(seen.at(-1)).toEqual(['left', 'right']);
    expect(composite.name).toContain('COMPOSE');
  });
  test('ResetsProperly: a reset reaches both sides', () => {
    const left = new L.Maximum('left', 2);
    const right = new L.Minimum('right', 2);
    const composite = compose(left, right, (l, r) => l.current.value + r.current.value);
    left.update(today, 1);
    right.update(today, -1);
    left.update(addDays(today, 1), -1);
    right.update(addDays(today, 1), 1);
    expect(left.periodsSinceMaximum).toBe(1);
    expect(right.periodsSinceMinimum).toBe(1);
    composite.reset();
    expectDefaultState(composite, 'CompositeIndicator');
    expectDefaultState(left, 'Maximum');
    expectDefaultState(right, 'Minimum');
    expect(left.periodsSinceMaximum).toBe(0);
    expect(right.periodsSinceMinimum).toBe(0);
  });
  test('a composer that returns a number is taken as the result too', () => {
    const left = new L.Identity('left');
    const right = new L.Identity('right');
    const composite = new L.CompositeIndicator('diff', left, right, (l, r) => l.current.value - r.current.value);
    left.update(today, 5);
    right.update(today, 3);
    expect(composite.current.value).toBe(2);
    expect(composite.name).toBe('diff');
  });
});

describe('FilteredIdentity with a JavaScript filter (FilteredIdentityTests)', () => {
  test('keeps the bars the filter accepts: close above open', () => {
    const filtered = new L.FilteredIdentity('filtered', (data) => data.close > data.open);
    const bar = (close, open) => { const b = new L.TradeBar(); b.close = close; b.open = open; return b; };
    filtered.update(bar(100, 50));
    filtered.update(bar(20, 50));
    filtered.update(bar(300, 50));
    expect(filtered.samples).toBe(3);
    expect(filtered.current.value).toBe(300);
    expect(filtered.previous.value).toBe(100);
    expect(filtered.isReady).toBe(true);
  });
});

describe('option Greeks (OptionBaseIndicatorTests) with a constant rate and dividend', () => {
  const option = L.QCSymbol.createOption('SPY', L.Market.USA, L.OptionStyle.American, L.OptionRight.Call, 450, dateTime(2023, 9, 1));
  const reference = dateTime(2023, 8, 1, 10);
  const feed = (indicator, days = 5, price = 500) => {
    for (let i = 0; i < days; i++) {
      indicator.update(new L.IndicatorDataPoint(option, addDays(reference, 1 + i), Math.max(price - 450, 0) * 1.1));
      indicator.update(new L.IndicatorDataPoint(option.underlying, addDays(reference, 1 + i), price));
    }
  };
  test('the option symbol carries its underlying, strike, right and expiry', () => {
    expect(option.securityType).toBe(L.SecurityType.Option);
    expect(option.underlying.value).toBe('SPY');
    expect(option.id.strikePrice).toBe(450);
    expect(option.id.optionRight).toBe(L.OptionRight.Call);
    expect(option.id.date.getTime()).toBe(dateTime(2023, 9, 1).getTime());
  });
  test('Delta, Gamma, Vega, Theta and Rho of a call are ready after the option and its underlying were priced, Delta within [-1, 1]', () => {
    const greeks = { Delta: new L.Delta('d', option, 0.0403, 0), Gamma: new L.Gamma('g', option, 0.0403, 0), Vega: new L.Vega('v', option, 0.0403, 0), Theta: new L.Theta('t', option, 0.0403, 0), Rho: new L.Rho('r', option, 0.0403, 0) };
    for (const [name, greek] of Object.entries(greeks)) {
      expect(greek.isReady, `${name} before data`).toBe(false);
      feed(greek);
      expect(greek.isReady, name).toBe(true);
      expect(greek.samples, name).toBe(10);
      expect(Number.isFinite(greek.current.value), name).toBe(true);
    }
    // five identical prices give the implied volatility solver little to work with: the magnitudes are not asserted, the range is
    expect(Math.abs(greeks.Delta.current.value)).toBeLessThanOrEqual(1);
    // the models the indicator was given
    expect(greeks.Delta.riskFreeRate.current.value).toBe(0.0403);
    expect(greeks.Delta.dividendYield.current.value).toBe(0);
    expect(greeks.Delta.optionSymbol.equals(option)).toBe(true);
  });
  test('ImpliedVolatility of the same prices is positive and consistent with the Delta computed from it', () => {
    const iv = new L.ImpliedVolatility('iv', option, 0.0403, 0);
    feed(iv);
    expect(iv.isReady).toBe(true);
    expect(iv.current.value).toBeGreaterThan(0);
    expect(iv.current.value).toBeLessThan(5);
    const delta = new L.Delta('d', option, 0.0403, 0);
    feed(delta);
    expect(delta.impliedVolatility.current.value).toBeCloseTo(iv.current.value, 9);
  });
  test('ZeroGreeksIfExpired, ResetsProperly, TimeMovesForward', () => {
    const delta = new L.Delta('d', option, 0.0403, 0);
    delta.update(new L.IndicatorDataPoint(option, dateTime(2099, 1, 1), 10));
    delta.update(new L.IndicatorDataPoint(option.underlying, dateTime(2099, 1, 1), 500));
    expect(delta.current.value).toBe(0);
    const fresh = new L.Delta('d', option, 0.0403, 0);
    feed(fresh);
    expect(fresh.isReady).toBe(true);
    fresh.reset();
    expectDefaultState(fresh, 'Delta');
    const backwards = new L.Delta('d', option, 0.0403, 0);
    for (let i = 10; i > 0; i--) {
      backwards.update(new L.IndicatorDataPoint(option, addDays(reference, 1 + i), 55));
      backwards.update(new L.IndicatorDataPoint(option.underlying, addDays(reference, 1 + i), 500));
    }
    expect(backwards.samples).toBe(2);
  });
  test('a risk free rate model and a dividend yield model instead of constants', () => {
    const delta = new L.Delta(option, new L.ConstantRiskFreeRateInterestRateModel(0.05), new L.ConstantDividendYieldModel(0.01));
    feed(delta);
    expect(delta.isReady).toBe(true);
    expect(delta.riskFreeRate.current.value).toBe(0.05);
    expect(delta.dividendYield.current.value).toBe(0.01);
  });
});
