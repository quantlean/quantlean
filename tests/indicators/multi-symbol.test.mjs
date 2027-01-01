/**
 * The indicators that read more than one symbol, driven from JavaScript with hand-made bars as LEAN's tests drive them:
 * Alpha, Beta, Correlation, Covariance and LeastSquaresMovingAverageWithReference (two symbols paired by time, QuoteBars,
 * different time zones, the reference values the C# tests compute), the market breadth indicators AdvanceDecline*, ArmsIndex
 * and NewHighsNewLows* (stocks added and removed, a period ignored when a stock is missed), and the information coefficients
 * (CrossSectionalInformationCoefficient over a symbol collection with a JavaScript signal factory, TimeSeriesInformationCoefficient
 * over a signal indicator). Each test names the method of Tests/Indicators/<Type>Tests.cs it ports.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, dateTime, addDays } from './helpers.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;
const [spy, aapl, ibm, goog, msft] = ['SPY', 'AAPL', 'IBM', 'GOOG', 'MSFT'].map(equity);
const spx = L.QCSymbol.create('SPX', L.SecurityType.Index, L.Market.USA);
const btcusd = L.QCSymbol.create('BTCUSD', L.SecurityType.Crypto, L.Market.Coinbase);
const reference = dateTime(2020, 1, 1);
const today = dateTime(2024, 1, 2);
const minutes = (base, m) => new Date(base.getTime() + m * 60_000);
/** a TradeBar built as the C# object initializers build it: the properties set in the order written */
const bar = (fields) => { const b = new L.TradeBar(); for (const [k, v] of Object.entries(fields)) b[k] = v; return b; };
/** a daily bar of a symbol with start and end times a day apart, as the two symbol tests make them */
const daily = (symbol, close, dayOffset) => bar({ symbol, low: 1, high: 2, volume: 100, close, time: addDays(reference, 1 + dayOffset), endTime: addDays(reference, 2 + dayOffset) });
/** a QuoteBar with ask and bid bars (the bid left out where the C# test leaves it out) */
const quote = (symbol, time, askClose, withBid) => { const q = new L.QuoteBar(); q.symbol = symbol; q.ask = new L.Bar(1, 2, 1, askClose); if (withBid) q.bid = new L.Bar(1, 2, 1, askClose); q.time = time; return q; };
const sampleVariance = (xs) => { const mean = xs.reduce((a, b) => a + b, 0) / xs.length; return xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1); };
const sampleCovariance = (xs, ys) => { const mx = xs.reduce((a, b) => a + b, 0) / xs.length; const my = ys.reduce((a, b) => a + b, 0) / ys.length; return xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / (xs.length - 1); };

afterEach(() => { bridge.collect({ force: true }); });

describe('Alpha (AlphaIndicatorTests)', () => {
  const feed = (indicator, period, check) => {
    for (let i = 0; i <= period; i++) {
      indicator.update(daily(aapl, 100 + i, i));
      expect(Math.abs(indicator.current.value), `after the target at ${i}`).toBeLessThanOrEqual(1e-10);
      indicator.update(daily(spx, 200 + i * 3, i));
      if (i < period) expect(Math.abs(indicator.current.value), `before the period at ${i}`).toBeLessThanOrEqual(1e-10); else check(indicator.current.value);
    }
  };
  test('EqualAlphaValue: a five day alpha of a linear target against a linear reference', () => {
    feed(new L.Alpha('testAlphaIndicator', aapl, spx, 5), 5, (v) => expect(Math.abs(v - 0.0032053150)).toBeLessThanOrEqual(1e-10));
  });
  test('RiskFreeRate: a constant risk free rate lowers the alpha', () => {
    feed(new L.Alpha('testAlphaIndicator', aapl, spx, 5, 0.0002), 5, (v) => expect(Math.abs(v - 0.0030959108)).toBeLessThanOrEqual(1e-10));
  });
  test('RiskFreeRate252, NoRiskFreeRate252 (as a zero rate), ConstantZeroRiskFreeRateModel, ConstantRiskFreeRateModel: a beta over 252 days, the rate as a number or a model', () => {
    const cases = [
      [new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252, 0.0025), -0.0000620852],
      [new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252, 0.0), 0.0008518139],
      [new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252, new L.ConstantRiskFreeRateInterestRateModel(0.0)), 0.0008518139],
      [new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252, new L.ConstantRiskFreeRateInterestRateModel(0.0025)), -0.0000620852],
    ];
    for (const [indicator, expected] of cases) feed(indicator, 252, (v) => expect(Math.abs(v - expected)).toBeLessThanOrEqual(1e-10));
  });
  test('known divergence (NoRiskFreeRate252): new Alpha(name, target, reference, 1, 252) is (period 1, risk free rate 252) through the bridge, (alpha period 1, beta period 252) in C#', () => {
    // MemberResolver scores a JavaScript number against decimal (8) above int (7), so with two constructors of the same arity the one
    // with the decimal parameter wins, whatever the value; C# reads the literal 252 as an int. Pinned as it stands: the call that C#
    // accepts is refused here by Alpha's own rule on the beta period, and the six argument form says what is meant
    expect(() => new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252)).toThrow('The beta period must be equal or greater than 2');
    // and `null` in the sixth place ties the nullable decimal with the IRiskFreeInterestRateModel overload, where the first declared
    // wins: the indicator is built around a null model and fails at its first input (C#'s `riskFreeRate: null` is a named argument)
    const nullRate = new L.Alpha('testAlphaIndicator', aapl, spx, 1, 252, null);
    expect(nullRate.warmUpPeriod).toBe(253);
    expect(() => { for (let i = 0; i <= 252; i++) { nullRate.update(daily(aapl, 100 + i, i)); nullRate.update(daily(spx, 200 + i * 3, i)); } }).toThrow(/Object reference/);
  });
  test('AcceptsQuoteBarsAsInput, TimeMovesForward: QuoteBars of two symbols running backwards in time leave two samples', () => {
    const indicator = new L.Alpha('testAlphaIndicator', ibm, spy, 5);
    for (let i = 10; i > 0; i--) { indicator.update(quote(ibm, addDays(reference, 1 + i), 500, true)); indicator.update(quote(spy, addDays(reference, 1 + i), 500, false)); }
    expect(indicator.samples).toBe(2);
  });
});

describe('Beta (BetaIndicatorTests)', () => {
  test('EqualBetaValue and NotEqualBetaValue', () => {
    const equal = new L.Beta('testBetaIndicator', aapl, spx, 5);
    for (let i = 0; i < 3; i++) { equal.update(daily(aapl, i + 1, i)); equal.update(daily(spx, i + 1, i)); }
    expect(equal.current.value).toBeCloseTo(1, 4);
    const notEqual = new L.Beta('testBetaIndicator', aapl, spx, 5);
    for (let i = 0; i < 3; i++) { notEqual.update(bar({ symbol: aapl, low: 1, high: 2, volume: 100, close: i + 1, time: addDays(reference, 1 + i) })); notEqual.update(bar({ symbol: spx, low: 1, high: 2, volume: 100, close: i + 2, time: addDays(reference, 1 + i) })); }
    expect(notEqual.current.value).not.toBe(1);
  });
  test('ValidateBetaCalculation: covariance of the returns over the variance of the reference returns, duplicates of a day ignored', () => {
    const beta = new L.Beta(aapl, spx, 3);
    const bars = [[aapl, 10, 0], [spx, 35, 0], [aapl, 2, 1], [aapl, 2, 1], [aapl, 15, 2], [spx, 80, 2], [spx, 4, 3], [spx, 4, 3], [spx, 37, 4], [aapl, 90, 4], [aapl, 105, 5], [spx, 302, 5]];
    for (const [symbol, close, day] of bars) beta.update(daily(symbol, close, day));
    const closeAAPL = [10, 15, 90, 105];
    const closeSPX = [35, 80, 37, 302];
    const returns = (xs) => xs.slice(1).map((x, i) => (x - xs[i]) / xs[i]);
    const expected = sampleCovariance(returns(closeAAPL), returns(closeSPX)) / sampleVariance(returns(closeSPX));
    expect(beta.current.value).toBeCloseTo(expected, 9);
  });
  test('BetaWithDifferentTimeZones: an equity of New York and a crypto pair of UTC paired by day', () => {
    const indicator = new L.Beta(spy, btcusd, 5);
    for (let i = 0; i < 10; i++) { indicator.update(daily(spy, i + 1, i)); indicator.update(daily(btcusd, i + 1, i)); }
    expect(indicator.current.value).toBe(1);
  });
  test('AcceptsQuoteBarsAsInput', () => {
    const indicator = new L.Beta('testBetaIndicator', ibm, spy, 5);
    for (let i = 10; i > 0; i--) { indicator.update(quote(ibm, addDays(reference, 1 + i), 500, true)); indicator.update(quote(spy, addDays(reference, 1 + i), 500, false)); }
    expect(indicator.samples).toBe(2);
  });
});

describe('Correlation and Covariance (CorrelationPearsonTests, CorrelationSpearmanTests, CovarianceTests)', () => {
  for (const type of ['Pearson', 'Spearman']) {
    test(`${type}: EqualCorrelationValue, NotEqualCorrelationValue, CorrelationWithDifferentTimeZones`, () => {
      const equal = new L.Correlation('testCorrelationIndicator', aapl, spx, 3, L.CorrelationType[type]);
      for (let i = 0; i < 3; i++) { equal.update(daily(aapl, i + 1, i)); equal.update(daily(spx, i + 1, i)); }
      expect(equal.current.value).toBe(1);
      const notEqual = new L.Correlation('testCorrelationIndicator', aapl, spx, 3, L.CorrelationType[type]);
      for (let i = 0; i < 3; i++) { notEqual.update(daily(aapl, i + 1, i)); notEqual.update(daily(spx, i + 2, i)); }
      expect(notEqual.current.value).not.toBe(0);
      const zones = new L.Correlation(spy, btcusd, 3, L.CorrelationType[type]);
      for (let i = 0; i < 10; i++) { zones.update(daily(spy, i + 1, i)); zones.update(daily(btcusd, i + 1, i)); }
      expect(zones.current.value).toBe(1);
    });
  }
  test('Correlation.AcceptsQuoteBarsAsInput', () => {
    const indicator = new L.Correlation('testCorrelationIndicator', ibm, spy, 5);
    for (let i = 10; i > 0; i--) { indicator.update(quote(ibm, addDays(reference, 1 + i), 500, true)); indicator.update(quote(spy, addDays(reference, 1 + i), 500, false)); }
    expect(indicator.samples).toBe(2);
  });
  test('ValidateCovarianceCalculation, CovarianceWithDifferentTimeZones, AcceptsQuoteBarsAsInput', () => {
    const cov = new L.Covariance(aapl, spx, 3);
    const bars = [[aapl, 10, 0], [spx, 35, 0], [aapl, 2, 1], [aapl, 2, 1], [aapl, 15, 2], [spx, 80, 2], [spx, 4, 3], [spx, 4, 3], [spx, 37, 4], [aapl, 90, 4], [aapl, 105, 5], [spx, 302, 5]];
    for (const [symbol, close, day] of bars) cov.update(daily(symbol, close, day));
    const returns = (xs) => xs.slice(1).map((x, i) => (x - xs[i]) / xs[i]);
    expect(cov.current.value).toBeCloseTo(sampleCovariance(returns([10, 15, 90, 105]), returns([35, 80, 37, 302])), 9);
    const zones = new L.Covariance(spy, btcusd, 5);
    for (let i = 0; i < 10; i++) { zones.update(daily(spy, i + 1, i)); zones.update(daily(btcusd, i + 1, i)); }
    expect(zones.current.value).toBeGreaterThan(0);
    const quotes = new L.Covariance('testCovarianceIndicator', ibm, spy, 5);
    for (let i = 10; i > 0; i--) { quotes.update(quote(ibm, addDays(reference, 1 + i), 500, true)); quotes.update(quote(spy, addDays(reference, 1 + i), 500, false)); }
    expect(quotes.samples).toBe(2);
  });
});

describe('LeastSquaresMovingAverageWithReference (LeastSquaresMovingAverageWithReferenceTests)', () => {
  test('ValidateCalculation: the regression of the target on the reference over the paired days', () => {
    const indicator = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 3);
    const bars = [[aapl, 10, 0], [spx, 35, 0], [aapl, 2, 1], [aapl, 15, 2], [spx, 80, 2], [spx, 4, 3], [spx, 37, 4], [aapl, 90, 4], [aapl, 105, 5], [spx, 302, 5]];
    for (const [symbol, close, day] of bars) indicator.update(daily(symbol, close, day));
    const closeAAPL = [15, 90, 105];
    const closeSPX = [80, 37, 302];
    const n = 3;
    const sumX = closeSPX.reduce((a, b) => a + b, 0);
    const sumY = closeAAPL.reduce((a, b) => a + b, 0);
    const sumXy = closeSPX.reduce((a, x, i) => a + x * closeAAPL[i], 0);
    const sumXx = closeSPX.reduce((a, x) => a + x * x, 0);
    const slope = (n * sumXy - sumX * sumY) / (n * sumXx - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;
    expect(indicator.slope.current.value).toBeCloseTo(slope, 9);
    expect(indicator.intercept.current.value).toBeCloseTo(intercept, 9);
    expect(indicator.current.value).toBeCloseTo(intercept + slope * closeSPX[2], 9);
  });
  test('ProjectsTheReferenceWithALinearRelationship, ReturnsTheTargetPriceWhenTheReferenceDoesNotChange, WorksWithDifferentTimeZones', () => {
    const linear = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 5);
    for (let i = 0; i < 10; i++) { linear.update(daily(spx, 100 + i, i)); linear.update(daily(aapl, 2 * (100 + i) + 1, i)); }
    expect(linear.slope.current.value).toBeCloseTo(2, 9);
    expect(linear.intercept.current.value).toBeCloseTo(1, 9);
    expect(linear.current.value).toBeCloseTo(2 * 109 + 1, 9);
    const flat = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 5);
    for (let i = 0; i < 10; i++) { flat.update(daily(aapl, 200 + i, i)); flat.update(daily(spx, 100, i)); }
    expect(flat.current.value).toBe(209);
    expect(flat.slope.current.value).toBe(0);
    expect(flat.intercept.current.value).toBe(0);
    const zones = new L.LeastSquaresMovingAverageWithReference(spy, btcusd, 5);
    for (let i = 0; i < 10; i++) { zones.update(daily(spy, 2 * (100 + i) + 1, i)); zones.update(daily(btcusd, 100 + i, i)); }
    expect(zones.isReady).toBe(true);
    expect(zones.slope.current.value).toBeCloseTo(2, 9);
    expect(zones.current.value).toBeCloseTo(2 * 109 + 1, 9);
  });
  test('PairsPricesByTimeRegardlessOfArrivalOrder, DoesNotPairPricesFromDifferentTimes, AcceptsQuoteBarsAsInput', () => {
    const targetFirst = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 5);
    const referenceFirst = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 5);
    for (let i = 0; i < 10; i++) {
      const target = daily(aapl, 200 + i * 3, i);
      const ref = daily(spx, 100 + i, i);
      targetFirst.update(target); targetFirst.update(ref);
      referenceFirst.update(ref); referenceFirst.update(target);
    }
    expect(targetFirst.isReady).toBe(true);
    expect(targetFirst.current.value).toBe(referenceFirst.current.value);
    const unpaired = new L.LeastSquaresMovingAverageWithReference(aapl, spx, 5);
    for (let i = 0; i < 5; i++) { unpaired.update(daily(aapl, 200 + i * 3, i)); unpaired.update(daily(spx, 100 + i, i)); }
    const last = unpaired.current.value;
    unpaired.update(daily(aapl, 500, 5));
    expect(unpaired.current.value).toBe(last);
    const quotes = new L.LeastSquaresMovingAverageWithReference(ibm, spy, 5);
    for (let i = 0; i < 10; i++) { const r = 100 + i; quotes.update(quote(ibm, addDays(reference, 1 + i), 2 * r + 1, true)); quotes.update(quote(spy, addDays(reference, 1 + i), r, true)); }
    expect(quotes.isReady).toBe(true);
    expect(quotes.slope.current.value).toBeCloseTo(2, 9);
    expect(quotes.current.value).toBeCloseTo(2 * 109 + 1, 9);
  });
});

describe('market breadth (AdvanceDeclineDifferenceTests, AdvanceDeclineRatioTests, AdvanceDeclineRatioVolumeTests, ArmsIndexTests)', () => {
  const breadth = (type) => { const i = new L[type]('test_name'); for (const s of [aapl, ibm, goog]) i.add(s); return i; };
  const tick = (symbol, minute, close, volume) => bar(volume === undefined ? { symbol, close, time: minutes(today, minute) } : { symbol, close, volume, time: minutes(today, minute) });
  test('IgnorePeriodIfAnyStockMissed: a minute without every stock counts nothing', () => {
    const run = (type, minutesOfRows, withVolume) => {
      const indicator = breadth(type);
      indicator.add(msft);
      minutesOfRows.forEach(([rows, expected], index) => {
        for (const [s, close, volume] of rows) indicator.update(tick(s, index + 1, close, withVolume ? volume : undefined));
        expect(indicator.current.value, `${type} minute ${index + 1}`).toBe(expected);
      });
    };
    run('AdvanceDeclineDifference', [
      [[[aapl, 1], [ibm, 1], [goog, 1], [msft, 1]], 0], [[[aapl, 2], [ibm, 0.5], [goog, 3]], 0], [[[aapl, 3], [ibm, 1], [goog, 2], [msft, 1]], 1],
      [[[aapl, 1], [ibm, 2], [goog, 3], [msft, 2]], 2], [[[aapl, 2], [ibm, 3], [msft, 1]], 2], [[[aapl, 2], [goog, 4], [msft, 5]], 2],
    ], false);
    run('AdvanceDeclineRatio', [
      [[[aapl, 1], [ibm, 1], [goog, 1], [msft, 1]], 0], [[[aapl, 2], [ibm, 0.5], [goog, 3]], 0], [[[aapl, 3], [ibm, 1], [goog, 2], [msft, 1]], 2],
      [[[aapl, 1], [ibm, 2], [goog, 1], [msft, 2]], 1], [[[aapl, 2], [ibm, 3], [msft, 1]], 1], [[[aapl, 2], [goog, 4], [msft, 5]], 1],
    ], false);
    run('AdvanceDeclineVolumeRatio', [
      [[[aapl, 1, 100], [ibm, 1, 100], [goog, 1, 100], [msft, 1, 100]], 0], [[[aapl, 2, 100], [ibm, 0.5, 100], [goog, 3, 100]], 0],
      [[[aapl, 3, 100], [ibm, 1, 100], [goog, 1, 200], [msft, 1, 100]], 1], [[[aapl, 1, 100], [ibm, 2, 250], [goog, 2, 100], [msft, 2, 150]], 5],
      [[[ibm, 3, 220], [goog, 2, 120], [msft, 1, 100]], 5], [[[aapl, 2, 70], [ibm, 3, 200], [goog, 3, 10]], 5],
    ], true);
    run('ArmsIndex', [
      [[[aapl, 1, 100], [ibm, 1, 100], [goog, 1, 100], [msft, 1, 100]], 0], [[[aapl, 2, 100], [ibm, 0.5, 100], [goog, 3, 100]], 0],
      [[[aapl, 3, 100], [ibm, 1, 100], [goog, 1, 200], [msft, 1, 100]], 2], [[[aapl, 1, 100], [ibm, 2, 250], [goog, 2, 100], [msft, 2, 150]], 3 / 5],
      [[[aapl, 2, 140], [goog, 5, 110], [msft, 1, 150]], 3 / 5], [[[aapl, 2, 120], [ibm, 3, 350], [goog, 4, 200]], 3 / 5],
    ], true);
  });
  test('WarmsUpOrdered: ready once every stock has two closes, with the first value', () => {
    const cases = [['AdvanceDeclineDifference', [[1, 1, 1], [1, 1, 1], [1, 1, 1]], 1], ['AdvanceDeclineRatio', [[1, 1, 1], [1, 1, 1], [1, 1, 1]], 2], ['AdvanceDeclineVolumeRatio', [[20, 5, 10]], 6], ['ArmsIndex', [[60, 10, 40]], 0.2]];
    for (const [type, volumes, expected] of cases) {
      const indicator = breadth(type);
      const second = volumes.length === 1 ? volumes[0] : [1, 1, 1];
      [aapl, ibm, goog].forEach((s) => indicator.update(tick(s, 1, 1, 1)));
      expect(indicator.isReady, type).toBe(false);
      [[aapl, 2], [ibm, 0.5], [goog, 3]].forEach(([s, close], i) => indicator.update(tick(s, 2, close, second[i])));
      expect(indicator.isReady, type).toBe(true);
      expect(indicator.current.value, type).toBe(expected);
    }
  });
});

describe('NewHighsNewLows (NewHighsNewLowsDifferenceTests, NewHighsNewLowsRatioTests, NewHighsNewLowsVolumeRatioTests)', () => {
  const hl = (symbol, minute, high, low, volume) => bar(volume === undefined ? { symbol, high, low, time: minutes(today, minute) } : { symbol, high, low, volume, time: minutes(today, minute) });
  const tracked = (type) => { const i = new L[type]('test_name', 2); for (const s of [aapl, ibm, goog]) i.add(s); return i; };
  test('IgnorePeriodIfAnyStockMissed: difference, ratio and volume ratio', () => {
    for (const [type, sub, expectations] of [['NewHighsNewLows', 'difference', [1, 2, 2, 2]], ['NewHighsNewLows', 'ratio', [2, 3, 3, 3]], ['NewHighsNewLowsVolume', 'volumeRatio', [2, 3, 3, 3]]]) {
      const indicator = tracked(type);
      indicator.add(msft);
      const v = type === 'NewHighsNewLowsVolume' ? 100 : undefined;
      const m = (minute, rows) => { for (const [s, high, low] of rows) indicator.update(hl(s, minute, high, low, v)); };
      m(1, [[aapl, 1, 1], [ibm, 1, 1], [goog, 1, 1], [msft, 1, 1]]);
      m(2, [[aapl, 2, 1], [ibm, 2, 1], [goog, 2, 1], [msft, 2, 1]]);
      expect(indicator[sub].current.value, `${sub} not ready`).toBe(0);
      for (const [s, high, low] of [[aapl, 3, 1], [ibm, 2, 0.5]]) indicator.update(hl(s, 3, high, low, v));
      indicator.update(bar(v === undefined ? { symbol: goog, close: 3, low: 1, time: minutes(today, 3) } : { symbol: goog, close: 3, low: 1, volume: v, time: minutes(today, 3) }));
      expect(indicator[sub].current.value, `${sub} with a stock missed`).toBe(0);
      m(4, [[aapl, 4, 1], [ibm, 2, 0.3], [goog, 3, 1], [msft, 4, 1]]);
      expect(indicator[sub].current.value, `${sub} minute 4`).toBe(expectations[0]);
      m(5, [[aapl, 5, 1], [ibm, 2, 0.2], [goog, 4, 1], [msft, 5, 1]]);
      expect(indicator[sub].current.value, `${sub} minute 5`).toBe(expectations[1]);
      m(6, [[aapl, 6, 1], [ibm, 3, 1], [msft, 6, 1]]);
      expect(indicator[sub].current.value, `${sub} minute 6`).toBe(expectations[2]);
      m(7, [[aapl, 7, 1], [goog, 5, 1], [msft, 7, 1]]);
      expect(indicator[sub].current.value, `${sub} minute 7`).toBe(expectations[3]);
    }
  });
  test('WarmsUpOrdered: ready after the period of every stock, difference 3, ratio 3, volume ratio 300', () => {
    for (const [type, sub, expected] of [['NewHighsNewLows', 'difference', 3], ['NewHighsNewLows', 'ratio', 3], ['NewHighsNewLowsVolume', 'volumeRatio', 300]]) {
      const indicator = tracked(type);
      const v = type === 'NewHighsNewLowsVolume' ? 100 : undefined;
      [aapl, ibm, goog].forEach((s) => indicator.update(hl(s, 1, 1, 1, v)));
      [[aapl, 2, 1], [ibm, 0.5, 1], [goog, 3, 1]].forEach(([s, high, low]) => indicator.update(hl(s, 2, high, low, v)));
      expect(indicator[sub].isReady, sub).toBe(false);
      [[aapl, 3, 1], [ibm, 4, 1], [goog, 5, 1]].forEach(([s, high, low]) => indicator.update(hl(s, 3, high, low, v)));
      expect(indicator[sub].isReady, sub).toBe(true);
      expect(indicator[sub].current.value, sub).toBe(expected);
    }
  });
});

describe('CrossSectionalInformationCoefficient (CrossSectionalInformationCoefficientTests): a JavaScript signal factory over a symbol collection', () => {
  const pricesBySymbol = new Map([
    [aapl, [10, 9.62, 9.35, 9.47, 9.89, 9.97, 9.87]], [ibm, [20, 20.95, 20, 20.72, 20.28, 19.56, 18.81]], [goog, [30, 29.43, 30.36, 29.39, 29.63, 30.04, 29.66]],
    [msft, [40, 40.19, 38.43, 36.74, 35.66, 36.3, 36.04]], [spy, [50, 49.07, 49.49, 49.26, 48.27, 49.69, 50.68]],
  ]);
  const symbols = [...pricesBySymbol.keys()];
  const expectedValues = [null, null, -0.7, -0.4, 0.3, -0.2, 0.9];
  const start = dateTime(2024, 1, 1);
  const createBar = (symbol, index, price) => new L.TradeBar(addDays(start, index), symbol, price, price, price, price, 1000, L.TimeSpan.fromDays(1));
  const updateAll = (indicator, index) => { for (const [symbol, prices] of pricesBySymbol) indicator.update(createBar(symbol, index, prices[index])); };
  const make = (syms = symbols, factory = () => new L.RateOfChange(1)) => new L.CrossSectionalInformationCoefficient(syms, factory);
  const round9 = (v) => { const r = Math.round(v * 1e9) / 1e9; return r === 0 ? 0 : r; };
  const published = (indicator) => { const out = []; indicator.updated.add((s, point) => out.push({ value: round9(point.value), endTime: point.endTime.getTime() })); return out; };
  test('ComputesSpearmanCorrelationAcrossAssets', () => {
    const indicator = make();
    expectedValues.forEach((expected, i) => {
      updateAll(indicator, i);
      expect(indicator.isReady, `index ${i}`).toBe(expected !== null);
      expect(indicator.current.value, `index ${i}`).toBeCloseTo(expected ?? 0, 9);
    });
  });
  test('CorrelatesAPeriodAsSoonAsEveryAssetHasData', () => {
    const indicator = make();
    for (let i = 0; i < 3; i++) updateAll(indicator, i);
    const value = indicator.current.value;
    for (const symbol of symbols.slice(1)) indicator.update(createBar(symbol, 3, 100));
    expect(indicator.current.value).toBe(value);
    indicator.update(createBar(symbols[0], 3, 100));
    expect(indicator.current.value).not.toBe(value);
  });
  test('CorrelatesAPeriodAnAssetHasNoDataForWhenTheNextOneStarts, KeepsCorrelatingTheOtherAssetsWhenOneStopsGettingData', () => {
    const skipping = make();
    const out = published(skipping);
    expectedValues.forEach((_, i) => {
      for (const [symbol, prices] of pricesBySymbol) if (i !== 3 || !symbol.equals(aapl)) skipping.update(createBar(symbol, i, prices[i]));
      if (i === 3) expect(out.length).toBe(1);
    });
    expect(out.map((p) => p.value)).toEqual([-0.7, -0.4, 0.1, -0.2, 0.9]);
    expect(out.map((p) => p.endTime)).toEqual([2, 3, 4, 5, 6].map((index) => createBar(aapl, index, 1).endTime.getTime()));
    const stopping = make();
    const stopped = published(stopping);
    expectedValues.forEach((_, i) => { for (const [symbol, prices] of pricesBySymbol) if (i <= 3 || !symbol.equals(aapl)) stopping.update(createBar(symbol, i, prices[i])); });
    expect(stopped.map((p) => p.value)).toEqual([-0.7, -0.4, 0.2, 0]);
    stopping.update(createBar(ibm, expectedValues.length, 100));
    expect(stopped.map((p) => p.value)).toEqual([-0.7, -0.4, 0.2, 0, 1]);
  });
  test('CorrelatesAPeriodAtOnceAfterAnAssetIsRemoved, CorrelatesAPeriodAnAssetHasNoDataForAndIsThenRemovedFrom', () => {
    const removed = make();
    const out = published(removed);
    expectedValues.forEach((_, i) => {
      if (i === 4) { removed.remove(aapl); expect(removed.signals.containsKey(aapl)).toBe(false); }
      updateAll(removed, i);
    });
    expect(out.map((p) => p.value)).toEqual([-0.7, -0.4, 0.2, 0, 1]);
    const late = make();
    const lateOut = published(late);
    expectedValues.forEach((_, i) => {
      for (const [symbol, prices] of pricesBySymbol) if (i < 3 || !symbol.equals(aapl)) late.update(createBar(symbol, i, prices[i]));
      if (i === 3) late.remove(aapl);
    });
    expect(lateOut.map((p) => p.value)).toEqual([-0.7, -0.4, 0.2, 0, 1]);
    expect(lateOut.map((p) => p.endTime)).toEqual([2, 3, 4, 5, 6].map((index) => createBar(aapl, index, 1).endTime.getTime()));
  });
  test('DoesNotCorrelateAPeriodAgainWhenAnAssetIsAddedAfterIt, with a moving average chained by IndicatorExtensions.of', () => {
    const assets = [aapl, ibm, goog];
    const indicator = make(assets);
    const average = L.IndicatorExtensions.of(new L.SimpleMovingAverage(3), indicator);
    const out = published(indicator);
    expectedValues.forEach((_, i) => {
      for (const symbol of assets) indicator.update(createBar(symbol, i, pricesBySymbol.get(symbol)[i]));
      if (i === 2) {
        indicator.add(msft);
        const b = createBar(msft, i, pricesBySymbol.get(msft)[i]);
        b.time = new Date(b.time.getTime() + 3_600_000);
        b.endTime = new Date(b.endTime.getTime() + 3_600_000);
        indicator.update(b);
        expect(out.length).toBe(1);
      } else if (i > 2) indicator.update(createBar(msft, i, pricesBySymbol.get(msft)[i]));
    });
    const expected = [-0.5, -1, 0.4, -0.4, 0.8];
    expect(out.map((p) => p.value)).toEqual(expected);
    expect(average.samples).toBe(expected.length);
    expect(average.current.value).toBeCloseTo(expected.slice(-3).reduce((a, b) => a + b, 0) / 3, 9);
  });
  test('AddsAssets: the signal of an asset already tracked is kept', () => {
    const indicator = make([ibm, goog]);
    const ibmSignal = indicator.signals.get(ibm);
    for (const symbol of symbols) indicator.add(symbol);
    expect(indicator.signals.count).toBe(pricesBySymbol.size);
    expect(indicator.signals.get(ibm).equals(ibmSignal)).toBe(true);
    expectedValues.forEach((expected, i) => { updateAll(indicator, i); expect(indicator.current.value, `index ${i}`).toBeCloseTo(expected ?? 0, 9); });
  });
  test('SkipsTheReturnOfAnAssetWhosePreviousPriceIsZero, IgnoresInputsOfAssetsItDoesNotTrack, WaitsForThreeAssets', () => {
    const zero = make();
    const out = published(zero);
    expectedValues.forEach((_, i) => { for (const [symbol, prices] of pricesBySymbol) zero.update(createBar(symbol, i, i === 3 && symbol.equals(aapl) ? 0 : prices[i])); });
    expect(out.map((p) => p.value)).toEqual([-0.7, -0.2, 0.2, -0.1, 0.9]);
    const ignoring = make();
    expectedValues.forEach((expected, i) => { ignoring.update(createBar(btcusd, i, 100 + i)); updateAll(ignoring, i); expect(ignoring.current.value, `index ${i}`).toBeCloseTo(expected ?? 0, 9); });
    const two = make([aapl, ibm]);
    let count = 0;
    two.updated.add(() => count++);
    expectedValues.forEach((_, i) => { two.update(createBar(aapl, i, pricesBySymbol.get(aapl)[i])); two.update(createBar(ibm, i, pricesBySymbol.get(ibm)[i])); });
    expect(two.isReady).toBe(false);
    expect(count).toBe(0);
  });
  test('ThrowsWhenASignalIsAlsoUpdatedElsewhere, RejectsACompositeSignal, WarmUpPeriodIsTheSamplesNeededToBeReady', () => {
    const signals = new Map(symbols.map((s) => [s, new L.RateOfChange(1)]));
    const shared = make(symbols, (symbol) => [...signals].find(([s]) => s.equals(symbol))[1]);
    expect(() => {
      expectedValues.forEach((_, i) => { const b = createBar(aapl, i, pricesBySymbol.get(aapl)[i]); signals.get(aapl).update(b.endTime, b.close); updateAll(shared, i); });
    }).toThrow();
    expect(() => make(symbols, () => L.IndicatorExtensions.times(new L.RateOfChange(1), -1))).toThrow();
    const warm = make(symbols, () => new L.RateOfChange(2));
    for (let i = 0; i < warm.warmUpPeriod; i++) { expect(warm.isReady).toBe(false); updateAll(warm, i); }
    expect(warm.isReady).toBe(true);
  });
  test('UpdatesAndResetsItsSignals, PublishesOneValuePerCrossSection', () => {
    const indicator = make();
    expectedValues.forEach((_, i) => updateAll(indicator, i));
    for (const [, signal] of indicator.signals) expect(signal.samples).toBe(expectedValues.length);
    indicator.reset();
    expect(indicator.isReady).toBe(false);
    expect(indicator.current.value).toBe(0);
    for (const [, signal] of indicator.signals) expect(signal.samples).toBe(0);
    expectedValues.forEach((expected, i) => { updateAll(indicator, i); expect(indicator.current.value, `index ${i}`).toBeCloseTo(expected ?? 0, 9); });
    const once = make();
    const average = L.IndicatorExtensions.of(new L.SimpleMovingAverage(3), once);
    const out = published(once);
    expectedValues.forEach((_, i) => updateAll(once, i));
    const defined = expectedValues.filter((v) => v !== null);
    expect(out.map((p) => p.value)).toEqual(defined);
    expect(average.samples).toBe(defined.length);
    expect(average.current.value).toBeCloseTo(defined.slice(-3).reduce((a, b) => a + b, 0) / 3, 9);
  });
  test('CorrelatesALargeCrossSection: a thousand symbols, two values published', () => {
    const many = Array.from({ length: 1000 }, (_, i) => L.QCSymbol.create(`A${i}`, L.SecurityType.Equity, L.Market.USA));
    const indicator = make(many);
    let count = 0;
    indicator.updated.add(() => count++);
    for (let period = 0; period < 4; period++) for (let i = 0; i < many.length; i++) indicator.update(createBar(many[i], period, 100 * (1 + 0.0001 * (i + 1)) ** period));
    expect(indicator.isReady).toBe(true);
    expect(round9(indicator.current.value)).toBe(1);
    expect(count).toBe(2);
  });
});

describe('TimeSeriesInformationCoefficient (TimeSeriesInformationCoefficientTests): a signal indicator against the next return', () => {
  const prices = [100, 98.94, 96.87, 97.75, 95.24, 95.45, 94.68, 92.17, 92.21, 89.65, 89.29, 86.99, 84.85, 84.47, 86.13];
  const expectedValues = [null, null, null, null, null, null, -0.8, -0.6, -0.6, -0.6, -0.6, -0.8, -0.9, -0.9, -0.3];
  const start = dateTime(2024, 1, 1);
  const createBar = (time, price) => new L.TradeBar(time, spy, price, price, price, price, 1000, L.TimeSpan.fromDays(1));
  test('ComputesSpearmanCorrelationOfSignalAndNextReturn', () => {
    const indicator = new L.TimeSeriesInformationCoefficient(new L.RateOfChange(1), 5);
    prices.forEach((p, i) => {
      indicator.update(createBar(addDays(start, i), p));
      expect(indicator.isReady, `index ${i}`).toBe(expectedValues[i] !== null);
      expect(indicator.current.value, `index ${i}`).toBeCloseTo(expectedValues[i] ?? 0, 9);
    });
  });
  test('WarmUpPeriodIsTheSamplesNeededToBeReady, UpdatesItsSignal, ConstantReturnsGiveZero', () => {
    const warm = new L.TimeSeriesInformationCoefficient(new L.RelativeStrengthIndex(3), 4);
    for (let i = 0; i < warm.warmUpPeriod; i++) { expect(warm.isReady).toBe(false); warm.update(createBar(addDays(start, i), prices[i])); }
    expect(warm.isReady).toBe(true);
    const signal = new L.RateOfChange(1);
    const indicator = new L.TimeSeriesInformationCoefficient(signal, 5);
    indicator.update(createBar(start, 100));
    indicator.update(createBar(addDays(start, 1), 110));
    expect(signal.samples).toBe(2);
    expect(signal.current.value).toBeCloseTo(0.1, 12);
    const constant = new L.TimeSeriesInformationCoefficient(new L.RateOfChange(1), 3);
    for (let i = 0; i < 10; i++) constant.update(createBar(addDays(start, i), 100));
    expect(constant.isReady).toBe(true);
    expect(constant.current.value).toBe(0);
  });
  test('ResetsItsSignal', () => {
    const signal = new L.RateOfChange(1);
    const indicator = new L.TimeSeriesInformationCoefficient(signal, 5);
    prices.forEach((p, i) => indicator.update(createBar(addDays(start, i), p)));
    expect(indicator.isReady).toBe(true);
    indicator.reset();
    expect(indicator.isReady).toBe(false);
    expect(indicator.current.value).toBe(0);
    expect(signal.samples).toBe(0);
    prices.forEach((p, i) => { indicator.update(createBar(addDays(start, i), p)); expect(indicator.current.value, `index ${i}`).toBeCloseTo(expectedValues[i] ?? 0, 9); });
  });
  test('SkipsTheReturnFromAZeroPrice', () => {
    const zeroPrices = [100, 101, 0, 102, 103.5, 103, 105, 104, 106.5];
    const expected = [null, null, null, null, null, -0.5, -1, -1, -1];
    const indicator = new L.TimeSeriesInformationCoefficient(new L.RateOfChange(1), 3);
    zeroPrices.forEach((p, i) => {
      indicator.update(createBar(addDays(start, i), p));
      expect(indicator.isReady, `index ${i}`).toBe(expected[i] !== null);
      expect(indicator.current.value, `index ${i}`).toBeCloseTo(expected[i] ?? 0, 9);
    });
  });
  test('ThrowsWhenItsSignalIsAlsoUpdatedElsewhere, ThrowsWhenItsSignalRejectsAnInput, RejectsACompositeSignal, ThrowsWhenPeriodIsLessThanThree', () => {
    for (const elsewhereFirst of [true, false]) {
      const signal = new L.RateOfChange(1);
      const indicator = new L.TimeSeriesInformationCoefficient(signal, 5);
      expect(() => {
        prices.forEach((p, i) => {
          const b = createBar(addDays(start, i), p);
          if (elsewhereFirst) { signal.update(b.endTime, b.close); indicator.update(b); } else { indicator.update(b); signal.update(b.endTime, b.close); }
        });
      }, `elsewhere first ${elsewhereFirst}`).toThrow();
    }
    const ahead = new L.RateOfChange(1);
    ahead.update(createBar(addDays(start, 10), 100));
    const rejecting = new L.TimeSeriesInformationCoefficient(ahead, 5);
    expect(() => rejecting.update(createBar(start, 100))).toThrow();
    expect(() => new L.TimeSeriesInformationCoefficient(L.IndicatorExtensions.times(new L.RateOfChange(1), -1), 5)).toThrow();
    expect(() => new L.TimeSeriesInformationCoefficient(new L.RateOfChange(1), 2)).toThrow();
    expect(() => new L.TimeSeriesInformationCoefficient(new L.RateOfChange(1), 0)).toThrow();
  });
});
