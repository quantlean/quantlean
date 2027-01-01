/**
 * The cases LEAN's indicator tests make for one type at a time, beyond the reference data: a division by zero, a flat market,
 * bars without volume, a constructor refusing its arguments, readiness of the sub-indicators, the order of the Updated events
 * of bands and channels, the history window, the RollingWindow in full, a Session, the Greeks on the expiration day. Each test
 * names the method of Tests/Indicators/<Type>Tests.cs it ports; the indicator is driven from JavaScript.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, expectDefaultState, isMinValue, dateTime, addDays, addSeconds, concreteIndicatorTypes } from './helpers.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;
const spy = equity('SPY');
const aapl = equity('AAPL');
const today = dateTime(2024, 1, 2);
const minutes = (base, m) => new Date(base.getTime() + m * 60_000);
const dataStream = (count, value = (i) => i) => Array.from({ length: count }, (_, i) => new L.IndicatorDataPoint(addSeconds(today, i), value(i)));
/** a TradeBar built as the C# object initializers build it: the properties set in the order written */
const bar = (fields) => { const b = new L.TradeBar(); for (const [k, v] of Object.entries(fields)) b[k] = v; return b; };

afterEach(() => { bridge.collect({ force: true }); });

describe('constructors refusing their arguments', () => {
  test('PeriodBelowMinimumThrows: the message names the indicator and the period', () => {
    expect(() => new L.ChoppinessIndex(1)).toThrow('Period parameter for ChoppinessIndex indicator must be greater than 1 but was 1');
    expect(() => new L.LeastSquaresMovingAverage(1)).toThrow('Period parameter for LeastSquaresMovingAverage indicator must be greater than 1 but was 1.');
    expect(() => new L.RegressionChannel(1, 2)).toThrow('Period parameter for RegressionChannel indicator must be greater than 1 but was 1.');
    expect(() => new L.ValueAtRisk(2, 0.99)).toThrow('Period parameter for ValueAtRisk indicator must be greater than 2 but was 2');
    expect(() => new L.Beta(spy, aapl, 1)).toThrow('Period parameter for Beta indicator must be greater than 1 but was 1.');
    expect(() => new L.Covariance(spy, aapl, 1)).toThrow('Period parameter for Covariance indicator must be greater than 1 but was 1.');
    expect(() => new L.Correlation(spy, aapl, 2)).toThrow('Period parameter for Correlation indicator must be greater than 2 but was 2');
    expect(() => new L.LeastSquaresMovingAverageWithReference(aapl, spy, 1)).toThrow();
    expect(() => new L.Beta(spy, aapl, 2)).not.toThrow(); // PeriodOfTwoIsAccepted
    expect(() => new L.Covariance(spy, aapl, 2)).not.toThrow();
  });
  test('MovingAverageConvergenceDivergenceTests.FastPeriodLessThanSlowPeriod', () => {
    expect(() => new L.MovingAverageConvergenceDivergence(2, 3, 2)).not.toThrow();
    expect(() => new L.MovingAverageConvergenceDivergence(3, 3, 2)).toThrow();
    expect(() => new L.MovingAverageConvergenceDivergence(4, 3, 2)).toThrow();
  });
  test('WaveTrendOscillatorTests.ConstructorThrowsOnNonPositivePeriods', () => {
    expect(() => new L.WaveTrendOscillator(0, 21, 4)).toThrow();
    expect(() => new L.WaveTrendOscillator(10, 0, 4)).toThrow();
    expect(() => new L.WaveTrendOscillator(10, 21, 0)).toThrow();
  });
  test('AugenPriceSpikeTests.TestForPeriod, TimeSeriesForecastTests.CorrectPeriodSize', () => {
    expect(() => new L.AugenPriceSpike(1)).toThrow();
    expect(() => new L.AugenPriceSpike(2)).toThrow();
    expect(() => new L.TimeSeriesForecast(1)).toThrow();
    expect(() => new L.TimeSeriesForecast(2)).not.toThrow();
  });
  test('AutoregressiveIntegratedMovingAverageTests.RejectsAPeriodTooShortForItsOrders, then the shortest period is ready after period + 1 inputs', () => {
    const cases = [[1, 0, 1, 3], [1, 1, 1, 4], [2, 1, 2, 6], [1, 2, 0, 3], [1, -2, 1, 3], [1, -3, 2, 5]];
    const reference = dateTime(2020, 1, 1);
    for (const [ar, diff, ma, shortest] of cases) {
      expect(() => new L.AutoRegressiveIntegratedMovingAverage(ar, diff, ma, shortest - 1, true)).toThrow(`Period parameter for ARIMA(${ar}, ${diff}, ${ma}) indicator must be at least ${shortest} but was ${shortest - 1}`);
      const arima = new L.AutoRegressiveIntegratedMovingAverage(ar, diff, ma, shortest, true);
      for (let i = 0; i < shortest + 1; i++) arima.update(addDays(reference, i), 100 + Math.sin(i / 3) * 5);
      expect(arima.isReady, `ARIMA(${ar}, ${diff}, ${ma}) at period ${shortest}`).toBe(true);
    }
  });
  test('AutoregressiveIntegratedMovingAverageTests.AcceptsAnAutoRegressiveOrderAboveTheMovingAverageOrder', () => {
    const reference = dateTime(2020, 1, 1);
    for (const [ar, diff, ma] of [[2, 0, 1], [3, 1, 1], [4, 0, 2]]) {
      const arima = new L.AutoRegressiveIntegratedMovingAverage(ar, diff, ma, 50, true);
      for (let i = 0; i < 60; i++) arima.update(addDays(reference, i), 100 + Math.sin(i / 3) * 5);
      expect(arima.isReady).toBe(true);
    }
  });
});

describe('division by zero, flat markets and bars without volume', () => {
  test('ChaikinMoneyFlowTests.TestTradeBarsWithNoVolume and TestDivByZero', () => {
    const noVolume = new L.ChaikinMoneyFlow('CMF', 3);
    for (const data of dataStream(4)) noVolume.update(bar({ open: data.value, close: data.value, high: data.value, low: data.value, volume: 0 }));
    expect(noVolume.current.value).toBe(0);
    const flat = new L.ChaikinMoneyFlow('CMF', 3);
    for (const data of dataStream(4)) flat.update(bar({ open: data.value, close: data.value, high: 1, low: 1, volume: 1 }));
    expect(flat.current.value).toBe(0);
  });
  test('DeMarkerIndicatorTests.TestDivByZero', () => {
    const dem = new L.DeMarkerIndicator('DEM', 3);
    for (const data of dataStream(4)) dem.update(bar({ open: data.value, close: data.value, high: 1, low: 1, volume: 1 }));
    expect(dem.current.value).toBe(0);
  });
  test('MoneyFlowIndexTests.TestTradeBarsWithNoVolume: 100 without volume', () => {
    const mfi = new L.MoneyFlowIndex(3);
    for (const data of dataStream(4)) mfi.update(bar({ open: data.value, close: data.value, high: data.value, low: data.value, volume: 0 }));
    expect(mfi.current.value).toBe(100);
  });
  test('ConnorsRelativeStrengthIndexTests.DoesNotThrowDivisionByZero and IsReadyAfterPeriodUpdates', () => {
    const crsi = new L.ConnorsRelativeStrengthIndex(2, 2, 2);
    for (let i = 0; i < 10; i++) expect(() => crsi.update(addSeconds(today, i), 0)).not.toThrow();
    const ready = new L.ConnorsRelativeStrengthIndex(2, 3, 4);
    for (let i = 0; i < 4; i++) { expect(ready.isReady).toBe(false); ready.update(addSeconds(today, i), i + 1); }
    expect(ready.isReady).toBe(true);
  });
  test('HurstExponentTests and MesaAdaptiveMovingAverageTests.DoesNotThrowDivisionByZero, RelativeStrengthIndexTests stays within 0..100', () => {
    const he = new L.HurstExponent(2);
    for (let i = 0; i < 10; i++) expect(() => he.update(dateTime(2024, 12, 2, 12), 0)).not.toThrow();
    const mama = new L.MesaAdaptiveMovingAverage('MAMA');
    for (let i = 0; i < 500; i++) expect(() => mama.update(bar({ symbol: L.QCSymbol.empty, time: addSeconds(today, i), open: 0, low: 0, high: 0, close: 0 }))).not.toThrow();
    const rsi = new L.RelativeStrengthIndex(14, L.MovingAverageType.DoubleExponential);
    rsi.update(addSeconds(today, 0), 101);
    rsi.update(addSeconds(today, 1), 103);
    for (let i = 0; i < 500; i++) { rsi.update(addSeconds(today, 2 + i), 102); expect(rsi.current.value).toBeGreaterThanOrEqual(0); expect(rsi.current.value).toBeLessThanOrEqual(100); }
  });
  test('SharpeRatioTests: the same value gives zero, differing values not, zeros give zero', () => {
    const same = new L.SharpeRatio('SR', 10);
    for (let i = 0; i < 20; i++) same.update(new L.IndicatorDataPoint(today, 100000));
    expect(same.current.value).toBe(0);
    const differing = new L.SharpeRatio('SR', 10);
    for (let i = 0; i < 20; i++) differing.update(new L.IndicatorDataPoint(today, 100000 + i));
    expect(differing.current.value).not.toBe(0);
    const zeros = new L.SharpeRatio('SR', 10);
    for (let i = 0; i < 20; i++) zeros.update(new L.IndicatorDataPoint(today, 0));
    expect(zeros.current.value).toBe(0);
  });
  test('SortinoRatioTests: constant values give zero, increasing values not, the CME Group example is 4.417', () => {
    const constant = new L.SortinoRatio('SORTINO', 15);
    for (let i = 0; i < 20; i++) constant.update(new L.IndicatorDataPoint(addDays(today, i), 100000));
    expect(constant.current.value).toBe(0);
    const increasing = new L.SortinoRatio('SORTINO', 15);
    for (let i = 20; i > 0; i--) increasing.update(new L.IndicatorDataPoint(addDays(today, 20 - i), 100000 + i));
    expect(increasing.current.value).not.toBe(0);
    const annualReturns = [0.17, 0.15, 0.23, -0.05, 0.12, 0.09, 0.13, -0.04];
    const values = [1];
    annualReturns.forEach((r, i) => values.push(values[i] * (1 + r)));
    const cme = new L.SortinoRatio('SORTINO', annualReturns.length, 0);
    values.forEach((v, i) => cme.update(new L.IndicatorDataPoint(addDays(today, i), v)));
    expect(Number(cme.current.value.toPrecision(4))).toBe(4.417);
  });
  test('ValueAtRiskTests.DivisionByZero: zeros give zero and ready', () => {
    const indicator = new L.ValueAtRisk(252, 0.99);
    for (let i = 0; i < 252; i++) indicator.update(new L.IndicatorDataPoint(today, 0));
    expect(indicator.current.value).toBe(0);
    expect(indicator.isReady).toBe(true);
  });
  test('UltimateOscillatorTests.IndicatorWorksAsExpectedWhenPricesDontVary: 50 on a flat series', () => {
    const indicator = new L.UltimateOscillator(7, 14, 28);
    const time = dateTime(2000, 5, 28);
    for (let day = 1; day <= 56; day++) expect(() => indicator.update(bar({ time: addDays(time, day), close: 0, low: 0, high: 0, value: 0 }))).not.toThrow();
    expect(indicator.current.value).toBe(50);
  });
  test('StochasticTests.HandlesEqualMinAndMax: zero while high equals low', () => {
    const sto = new L.Stochastic('sto', 2, 2, 2);
    for (let i = 0; i < 4; i++) { sto.update(new L.TradeBar(addSeconds(today, i), spy, 1, 1, 1, 1, 1)); expect(sto.current.value).toBe(0); }
  });
  test('RelativeVigorIndexTests.SignalUpdatesOnFlatMarket: the signal counts 18 samples of 30 flat bars', () => {
    const rvi = new L.RelativeVigorIndex('RVI', 10);
    for (let i = 0; i < 30; i++) rvi.update(bar({ time: minutes(today, i), open: 105, high: 105, low: 105, close: 105, volume: 1000 }));
    expect(rvi.signal.samples).toBe(18);
  });
  test('ZigZagTests: equal values give a high pivot of zero and a low pivot of the value', () => {
    const date = dateTime(2024, 12, 2, 12);
    const high = new L.ZigZag('ZigZag', 0.05, 5);
    for (let i = 0; i < 10; i++) high.update(bar({ symbol: L.QCSymbol.empty, time: date, open: 5, low: 5, high: 5 }));
    expect(high.highPivot.current.value).toBe(0);
    const low = new L.ZigZag('ZigZag', 0.05, 5);
    for (let i = 0; i < 10; i++) low.update(bar({ symbol: L.QCSymbol.empty, time: date, open: 5, low: 5, high: 5 }));
    expect(low.lowPivot.current.value).toBe(5);
  });
  test('TargetDownsideDeviationTests.AlwaysZeroWitNonNegativeNumbers, ResetsProperlyTargetDownsideDeviation', () => {
    const tdd = new L.TargetDownsideDeviation(3);
    for (let i = 0; i < 100; i++) { tdd.update(addDays(dateTime(2000, 1, 1), i), i); expect(tdd.current.value).toBe(0); }
    const reset = new L.TargetDownsideDeviation(3);
    reset.update(today, 1); reset.update(addSeconds(today, 1), 5); reset.update(addSeconds(today, 2), 1); reset.update(addSeconds(today, 2), 4);
    expect(reset.isReady).toBe(true);
    reset.reset();
    expectDefaultState(reset, 'TargetDownsideDeviation');
  });
  test('AugenPriceSpikeTests.PeriodSet and DoesNotThrowOverflowException, TestWithStream', () => {
    const aps = new L.AugenPriceSpike(20);
    for (let i = 1; i <= 21; i++) { aps.update(minutes(today, i), i); expect(aps.isReady).toBe(false); expect(aps.current.value).toBe(0); }
    aps.update(minutes(today, 22), 22);
    expect(aps.isReady).toBe(true);
    expect(aps.current.value).toBeCloseTo(0.31192350881956543, 5);
    const wide = new L.AugenPriceSpike(5);
    for (const v of [1e27, 0, 1e-18, 1e27, 1]) expect(() => wide.update(dateTime(2024, 12, 2, 12), v)).not.toThrow();
    const stream = new L.AugenPriceSpike(22);
    for (const data of dataStream(50)) stream.update(data.time, data.value);
    expect(stream.isReady).toBe(true);
  });
  test('VolumeProfileTests.DoesNotFailWithZeroVolumeBars: the point of control across zero volume bars', () => {
    const cases = [
      [[314.25, 100, 314.25], [314.242, 100, 314.25], [314.248, 0, 314.25], [315.25, 100, 315.25], [315.241, 100, 315.25]],
      [[313.25, 100, 313.25], [313.243, 0, 313.25], [313.243, 0, 0], [313.243, 0, 0], [313.241, 0, 0]],
      [[314.243, 0, 314.25], [314.243, 0, 314.25], [314.243, 0, 0], [314.243, 0, 0], [315.243, 100, 315.25]],
      [[312.25, 100, 312.25], [312.243, 0, 312.25], [312.25, 100, 312.25], [312.243, 0, 312.25], [312.243, 100, 312.25]],
      [[313.243, 0, 313.25], [313.243, 0, 313.25], [313.25, 100, 313.25], [313.243, 0, 313.25], [313.243, 0, 0]],
      [[313.243, 0, 313.25], [313.243, 0, 313.25], [313.25, 0, 0], [313.243, 0, 0], [313.243, 0, 0]],
    ];
    const reference = dateTime(2000, 1, 1);
    cases.forEach((bars, c) => {
      const vp = new L.VolumeProfile(2);
      bars.forEach(([close, volume, poc], i) => {
        expect(() => vp.update(bar({ symbol: aapl, close, volume, time: addDays(reference, 1 + i) }))).not.toThrow();
        expect(vp.current.value, `case ${c} bar ${i}`).toBe(poc);
      });
    });
  });
  test('VolumeProfileTests and TimeProfileTests.ValueAreaGrowsToWholeProfileWithoutHanging', () => {
    const reference = dateTime(2000, 1, 1);
    for (const [volumes, percentage] of [[[100, 200, 300], 1], [[100, 0, 50], 1], [[100, 0, 50], 0.9]]) {
      const vp = new L.VolumeProfile(3, percentage);
      [10, 11, 12].forEach((close, i) => vp.update(bar({ symbol: aapl, close, volume: volumes[i], time: addDays(reference, 1 + i) })));
      expect(vp.valueAreaLow).toBe(10);
      expect(vp.valueAreaHigh).toBe(12);
    }
    const tp = new L.TimeProfile(3, 1);
    [10, 11, 12].forEach((close, i) => tp.update(bar({ symbol: aapl, close, volume: 100 * (i + 1), time: addDays(reference, 1 + i) })));
    expect(tp.valueAreaLow).toBe(10);
    expect(tp.valueAreaHigh).toBe(12);
  });
});

describe('readiness and the sub-indicators', () => {
  test('IsReadyAfterPeriodUpdates: SimpleMovingAverage, WindowIdentity, McGinleyDynamic, ZeroLagExponentialMovingAverage, PremierStochasticOscillator, AverageRange, VolumeWeightedAveragePriceIndicator, TomDemarkSequential', () => {
    const sma = new L.SimpleMovingAverage(3);
    sma.update(today, 1); sma.update(today, 1);
    expect(sma.isReady).toBe(false);
    sma.update(today, 1);
    expect(sma.isReady).toBe(true);
    const wi = new L.WindowIdentity(3);
    wi.update(today, 1); wi.update(today, 1);
    expect(wi.isReady).toBe(false);
    wi.update(today, 1);
    expect(wi.isReady).toBe(true);
    const mgd = new L.McGinleyDynamic(3);
    mgd.update(dateTime(2024, 7, 9, 0, 1), 1); mgd.update(dateTime(2024, 7, 9, 0, 2), 1);
    expect(mgd.isReady).toBe(false);
    mgd.update(dateTime(2024, 7, 9, 0, 3), 1);
    expect(mgd.isReady).toBe(true);
    const zlema = new L.ZeroLagExponentialMovingAverage(5);
    for (let i = 0; i < 6; i++) zlema.update(dateTime(2024, 7, 5, 0, i), 1);
    expect(zlema.isReady).toBe(false);
    zlema.update(dateTime(2024, 7, 5, 0, 6), 1);
    expect(zlema.isReady).toBe(true);
    expect(zlema.warmUpPeriod).toBe(7);
    const pso = new L.PremierStochasticOscillator(3, 2);
    for (let i = 0; i < 3 + 2 * (2 - 1); i++) pso.update(bar({ symbol: L.QCSymbol.empty, time: addSeconds(today, i), close: i }));
    expect(pso.isReady).toBe(true);
    const adr = new L.AverageRange(5);
    for (let i = 0; i < 5; i++) { expect(adr.isReady).toBe(false); adr.update(bar({ symbol: L.QCSymbol.empty, time: addSeconds(today, i), high: 2 * i, low: i })); }
    expect(adr.isReady).toBe(true);
    const vwap = new L.VolumeWeightedAveragePriceIndicator(3);
    vwap.update(new L.TradeBar(today, spy, 1, 1, 1, 1, 1)); vwap.update(new L.TradeBar(today, spy, 1, 1, 1, 1, 1));
    expect(vwap.isReady).toBe(false);
    vwap.update(new L.TradeBar(today, spy, 1, 1, 1, 1, 1));
    expect(vwap.isReady).toBe(true);
    const tds = new L.TomDemarkSequential('ABC');
    expect(tds.isReady).toBe(false);
    for (let i = 0; i < 6; i++) tds.update(new L.TradeBar());
    expect(tds.isReady).toBe(true);
  });
  test('AverageTrueRangeTests.TrueRangePropertyIsReadyAfterTwoUpdates', () => {
    const atr = new L.AverageTrueRange(14, L.MovingAverageType.Simple);
    expect(atr.trueRange.isReady).toBe(false);
    atr.update(bar({ time: today, open: 1, high: 3, low: 0.5, close: 2.75, volume: 1234567890 }));
    expect(atr.trueRange.isReady).toBe(false);
    atr.update(bar({ time: today, open: 1, high: 3, low: 0.5, close: 2.75, volume: 1234567890 }));
    expect(atr.trueRange.isReady).toBe(true);
  });
  test('KlingerVolumeOscillatorTests.SignalLineIsReadyAfterWarmUpPeriod', () => {
    const kvo = new L.KlingerVolumeOscillator(5, 10);
    expect(kvo.signal.isReady).toBe(false);
    for (let i = 0; i < kvo.warmUpPeriod; i++) kvo.update(bar({ time: addDays(today, i), close: 100 + i, volume: 1000 }));
    expect(kvo.signal.isReady).toBe(true);
  });
  test('WaveTrendOscillatorTests.IsReadyOnlyAfterAllSubIndicatorsAreReady', () => {
    const [channelPeriod, averagePeriod, signalPeriod] = [3, 4, 2];
    const wto = new L.WaveTrendOscillator(channelPeriod, averagePeriod, signalPeriod);
    const makeBar = (days) => { const close = 100 + days; return new L.TradeBar(addDays(dateTime(2024, 1, 1), days), spy, close, close + 5, close - 5, close, 100, L.Time.oneDay); };
    for (const sub of [wto.channelAverage, wto.channelDeviation, wto.channelIndexAverage, wto.signal]) expect(sub.isReady).toBe(false);
    expect(wto.isReady).toBe(false);
    for (let i = 0; i < channelPeriod; i++) { expect(wto.channelAverage.isReady).toBe(false); wto.update(makeBar(i)); }
    expect(wto.channelAverage.isReady).toBe(true);
    expect(wto.channelDeviation.isReady).toBe(false);
    for (let i = 0; i < channelPeriod - 1; i++) { expect(wto.channelDeviation.isReady).toBe(false); wto.update(makeBar(channelPeriod + i)); }
    expect(wto.channelDeviation.isReady).toBe(true);
    expect(wto.channelIndexAverage.isReady).toBe(false);
    for (let i = 0; i < averagePeriod - 1; i++) { expect(wto.channelIndexAverage.isReady).toBe(false); wto.update(makeBar(2 * channelPeriod - 1 + i)); }
    expect(wto.channelIndexAverage.isReady).toBe(true);
    expect(wto.signal.isReady).toBe(false);
    for (let i = 0; i < signalPeriod - 1; i++) { expect(wto.signal.isReady).toBe(false); expect(wto.isReady).toBe(false); wto.update(makeBar(2 * channelPeriod + averagePeriod - 2 + i)); }
    expect(wto.signal.isReady).toBe(true);
    expect(wto.isReady).toBe(true);
    expect(wto.samples).toBe(wto.warmUpPeriod);
  });
  test('IchimokuKinkoHyoTests.ComponentsAreNonZeroWhenIndicatorIsReady', () => {
    const indicator = new L.IchimokuKinkoHyo(2, 3, 2, 4, 2, 2);
    const date = dateTime(2017, 1, 1);
    for (let i = 1; i <= indicator.warmUpPeriod; i++) indicator.update(new L.TradeBar(addDays(date, i), spy, 100 * i, 200 * i, 100 * i, 200 * i, 500 * i));
    expect(indicator.isReady).toBe(true);
    for (const sub of [indicator.tenkan, indicator.kijun, indicator.senkouA, indicator.senkouB]) expect(sub.current.value).not.toBe(0);
  });
  test('SuperTrendTests.Getters', () => {
    const str = new L.SuperTrend(10, 3);
    for (const data of dataStream(100)) str.update(bar({ open: data.value, close: data.value, high: data.value, low: data.value, volume: data.value }));
    expect(str.isReady).toBe(true);
    for (const v of [str.basicUpperBand, str.basicLowerBand, str.currentTrailingUpperBand, str.currentTrailingLowerBand]) expect(v).not.toBe(0);
  });
  test('SwissArmyKnifeTests: the sub-indicators compute every tool at once, reset together, and the primary tool is the value', () => {
    const tools = ['Gauss', 'Butter', 'HighPass', 'TwoPoleHighPass', 'BandPass'];
    const sak = new L.SwissArmyKnife(20, 0.1, L.SwissArmyKnifeTool.Gauss);
    const standalone = Object.fromEntries(tools.map((t) => [t, new L.SwissArmyKnife(20, 0.1, L.SwissArmyKnifeTool[t])]));
    for (const data of dataStream(25)) {
      sak.update(data);
      for (const t of tools) { standalone[t].update(data); expect(sak[t[0].toLowerCase() + t.slice(1)].current.value, t).toBe(standalone[t].current.value); }
    }
    const small = new L.SwissArmyKnife(4, 0.1, L.SwissArmyKnifeTool.Gauss);
    for (const data of dataStream(5)) small.update(data);
    for (const t of tools) expect(small[t[0].toLowerCase() + t.slice(1)].isReady, t).toBe(true);
    small.reset();
    for (const t of tools) expect(small[t[0].toLowerCase() + t.slice(1)].isReady, t).toBe(false);
    for (const t of tools) {
      const primary = new L.SwissArmyKnife(20, 0.1, L.SwissArmyKnifeTool[t]);
      for (const data of dataStream(25)) { primary.update(data); expect(primary[t[0].toLowerCase() + t.slice(1)].current.value, t).toBe(primary.current.value); }
    }
  });
  test('BollingerBandsTests.LowerUpperBandUpdateOnce and RegressionChannelTests.LowerUpperChannelUpdateOnce: one Updated per band per input', () => {
    const bb = new L.BollingerBands(2, 2);
    let lower = 0, upper = 0;
    bb.lowerBand.updated.add(() => lower++);
    bb.upperBand.updated.add(() => upper++);
    bb.update(today, 1);
    expect([lower, upper]).toEqual([1, 1]);
    const rc = new L.RegressionChannel(2, 2);
    let lowerC = 0, upperC = 0;
    rc.lowerChannel.updated.add(() => lowerC++);
    rc.upperChannel.updated.add(() => upperC++);
    rc.update(today, 1);
    expect([lowerC, upperC]).toEqual([1, 1]);
  });
  test('BollingerBandsTests.DoesNotUpdateWhenStale: no Updated while the bands stand still once ready', () => {
    const period = 5;
    const bb = new L.BollingerBands(period, 2);
    let lastPercentB = null;
    let lastUpdateTime = null;
    bb.updated.add((s, e) => {
      if (bb.isReady && lastPercentB !== null && lastPercentB === bb.percentB.current.value && lastUpdateTime !== null) throw new Error('BollingerBand is stale and should not be updating');
      lastUpdateTime = e.time.getTime();
      lastPercentB = bb.percentB.current.value;
    });
    for (let i = 0; i < period; i++) bb.update(addSeconds(today, i), 1);
    let time = addSeconds(today, period);
    bb.update(time, 1);
    expect(lastUpdateTime).not.toBe(time.getTime());
    time = addSeconds(today, period + 1);
    bb.update(time, 2);
    expect(lastUpdateTime).toBe(time.getTime());
    expect(lastPercentB).toBe(bb.percentB.current.value);
  });
  test('RateOfChangeTests.IndicatorValueIsNotZeroWhenReady', () => {
    const roc = new L.RateOfChange(1);
    for (let i = 1; i <= roc.warmUpPeriod; i++) { roc.update(addSeconds(today, i), i); expect(roc.isReady).toBe(i === roc.warmUpPeriod); }
    expect(roc.current.value).toBeGreaterThan(0);
  });
  test('EaseOfMovementValueTests: PeriodSet, BarWithoutMovementBecomesThePrecedingBar, TestTradeBarsWithVolume', () => {
    const emv = new L.EaseOfMovementValue(3, 1);
    emv.update(bar({ symbol: aapl, low: 1, high: 2, volume: 100, time: minutes(today, 1) }));
    expect(emv.current.value).toBe(0);
    expect(emv.isReady).toBe(false);
    emv.update(bar({ symbol: aapl, low: 3, high: 4, volume: 200, time: minutes(today, 2) }));
    expect(emv.current.value).toBeCloseTo(0.005, 5);
    expect(emv.isReady).toBe(false);
    emv.update(bar({ symbol: aapl, low: 5, high: 6, volume: 300, time: minutes(today, 3) }));
    expect(emv.current.value).toBeCloseTo(0.00556, 5);
    expect(emv.isReady).toBe(true);
    emv.update(bar({ symbol: aapl, low: 6, high: 7, volume: 400, time: minutes(today, 4) }));
    expect(emv.current.value).toBeCloseTo(0.00639, 5);
    for (const flatVolume of [10000, 0]) {
      const flat = new L.EaseOfMovementValue(1, 10000);
      const time = dateTime(2024, 1, 2, 9, 30);
      flat.update(new L.TradeBar(time, spy, 9, 10, 8, 9, 10000, L.TimeSpan.fromMinutes(1)));
      flat.update(new L.TradeBar(minutes(time, 1), spy, 20, 20, 20, 20, flatVolume, L.TimeSpan.fromMinutes(1)));
      expect(flat.current.value).toBe(0);
      flat.update(new L.TradeBar(minutes(time, 2), spy, 20, 22, 20, 22, 10000, L.TimeSpan.fromMinutes(1)));
      expect(flat.current.value).toBe(2);
    }
    const withVolume = new L.EaseOfMovementValue();
    for (const data of dataStream(4)) expect(() => withVolume.update(bar({ open: data.value, close: data.value, high: data.value, low: data.value, volume: data.value }))).not.toThrow();
  });
  test('RelativeDailyVolumeTests: the most recent historical slot for an intraday gap and after the final time slot', () => {
    const rdv = new L.RelativeDailyVolume(2);
    for (const day of [dateTime(2024, 1, 1), dateTime(2024, 1, 2)]) {
      for (const [h, m] of [[9, 30], [9, 44], [16, 0], [16, 1]]) rdv.update(bar({ symbol: aapl, low: 1, high: 2, volume: 100, time: new Date(day.getTime() + (h * 60 + m) * 60_000) }));
    }
    rdv.update(bar({ symbol: aapl, low: 1, high: 2, volume: 50, time: dateTime(2024, 1, 3, 9, 45) }));
    expect(rdv.isReady).toBe(true);
    expect(rdv.current.value).toBe(50 / 200);
    const one = new L.RelativeDailyVolume(1);
    const start = dateTime(2024, 1, 2, 9, 30);
    one.update(bar({ symbol: spy, volume: 100, time: start }));
    one.update(bar({ symbol: spy, volume: 100, time: minutes(start, 1) }));
    one.update(bar({ symbol: spy, volume: 50, time: minutes(addDays(start, 1), 2) }));
    expect(one.isReady).toBe(true);
    expect(one.current.value).toBe(0.25);
  });
  test('PivotPointsHighLowTests.PivotPointPerType: the arrays of high, low and all pivots', () => {
    for (const pointType of ['Low', 'High', 'Both', 'None']) {
      // the C# test writes new PivotPointsHighLow(10, 20), which C# binds to (surroundingBarsCount, lastStoredValues); spelled out here, see the next test
      const pphl = new L.PivotPointsHighLow(10, 10, 20);
      for (let i = 0; i < pphl.warmUpPeriod; i++) {
        expect(pphl.isReady).toBe(false);
        let low = 1, high = 1;
        if (i === 10) { if (pointType === 'Low' || pointType === 'Both') low = 0; if (pointType === 'High' || pointType === 'Both') high = 2; }
        pphl.update(new L.TradeBar(addSeconds(today, i), aapl, i, high, low, i, i));
      }
      expect(pphl.isReady).toBe(true);
      const all = pphl.getAllPivotPointsArray();
      const lows = pphl.getLowPivotPointsArray();
      const highs = pphl.getHighPivotPointsArray();
      const expected = { None: [0, 0, 0], Both: [2, 1, 1], High: [1, 0, 1], Low: [1, 1, 0] }[pointType];
      expect([all.length, lows.length, highs.length], pointType).toEqual(expected);
      if (lows.length) expect(lows.some((p) => p.value === 0)).toBe(true);
      if (highs.length) expect(highs.some((p) => p.value === 2)).toBe(true);
      if (all.length) expect(all[0].constructor.name).toBe('PivotPoint');
    }
  });
  test('known divergence: new PivotPointsHighLow(10, 20) is (high 10, low 20) through the bridge where C# reads (surrounding 10, stored 20)', () => {
    // MemberResolver scores a filled default above an exact arity (docs/06-bridge.md, "the reverse of C# and pythonnet; harmless while
    // LEAN's shorter overloads forward the same defaults"); here the two constructors mean different things, so a low pivot that C#
    // finds after 10 surrounding bars the bridge's indicator waits 20 bars for. Pinned as it stands so a change of the rule shows
    const pphl = new L.PivotPointsHighLow(10, 20);
    for (let i = 0; i < pphl.warmUpPeriod; i++) pphl.update(new L.TradeBar(addSeconds(today, i), aapl, i, i === 10 ? 2 : 1, i === 10 ? 0 : 1, i, i));
    expect(pphl.isReady).toBe(true);
    expect(pphl.getHighPivotPointsArray().length, 'the high pivot after 10 surrounding bars').toBe(1);
    expect(pphl.getLowPivotPointsArray().length, 'the low pivot: 20 surrounding bars through the bridge, 10 in C#').toBe(0);
  });
  test('PivotPointsHighLowTests.StrictVsRelaxedHighPivotDetection and DefaultBehaviorIsStrict', () => {
    const run = (indicator) => { for (let i = 0; i < 5; i++) indicator.update(new L.TradeBar(addSeconds(dateTime(2020, 1, 1), i), aapl, 100, 100, 90, 95, 1000)); return indicator; };
    const strict = run(new L.PivotPointsHighLow(2, 2, undefined, true));
    expect(strict.getHighPivotPointsArray().length).toBe(0);
    expect(strict.getLowPivotPointsArray().length).toBe(0);
    const relaxed = run(new L.PivotPointsHighLow(2, 2, undefined, false));
    expect(relaxed.getHighPivotPointsArray().length).toBe(1);
    expect(relaxed.getHighPivotPointsArray()[0].value).toBe(100);
    expect(relaxed.getLowPivotPointsArray().length).toBe(1);
    expect(relaxed.getLowPivotPointsArray()[0].value).toBe(90);
    expect(run(new L.PivotPointsHighLow(2, 2)).getHighPivotPointsArray().length).toBe(0);
  });
  test('TomDemarkSequentialTests.GivenTradeBarsThenValidateExpectedResult for the buy and the sell setup', () => {
    const buy = [[110, 111, 109, 100], [110, 111, 109, 115], [110, 111, 109, 114], [110, 111, 109, 113], [110, 111, 109, 111], [110, 111, 109, 110], [108, 109, 107, 106], [106, 107, 105, 104], [104, 105, 103, 102], [102, 103, 101, 100], [100, 101, 91.5, 98], [98, 99, 95.5, 96], [96, 97, 96, 94], [94, 105, 104, 92]];
    const sell = [[90, 91, 89, 91], [90, 91, 89, 85], [90, 91, 89, 87], [90, 91, 89, 88], [90, 91, 89, 89], [90, 91, 89, 90], [91, 92, 90, 91], [92, 93, 91, 92], [93, 94, 92, 93], [94, 95, 93, 94], [95, 96, 94, 95], [96, 97, 95, 96], [97, 94, 95.5, 97], [98, 91.8, 90.8, 98]];
    for (const [prices, phase] of [[buy, L.TomDemarkSequentialPhase.BuySetup], [sell, L.TomDemarkSequentialPhase.SellSetup]]) {
      const indicator = new L.TomDemarkSequential('ABC');
      let time = dateTime(2023, 1, 1, 9, 30);
      let expectedStep = 1;
      prices.forEach(([open, high, low, close], index) => {
        const ready = indicator.update(new L.TradeBar(time, 'ABC', open, high, low, close, 1000));
        time = minutes(time, 1);
        if (index >= 5) {
          expect(ready, `bar ${index}`).toBe(true);
          expect(indicator.setupPhaseStepCount, `step at bar ${index}`).toBe(expectedStep++);
          expect(indicator.current.value, `phase at bar ${index}`).toBe(phase);
        } else expect(ready, `bar ${index}`).toBe(false);
      });
    }
  });
  test('MovingAverageTypeExtensionsTests.CreatesCorrectAveragingIndicator: AsIndicator of every moving average type', () => {
    const cases = [['Simple', 1, 'SimpleMovingAverage'], ['Exponential', 1, 'ExponentialMovingAverage'], ['Wilders', 1, 'WilderMovingAverage'], ['LinearWeightedMovingAverage', 1, 'LinearWeightedMovingAverage'], ['DoubleExponential', 1, 'DoubleExponentialMovingAverage'], ['TripleExponential', 1, 'TripleExponentialMovingAverage'], ['Triangular', 1, 'TriangularMovingAverage'], ['T3', 1, 'T3MovingAverage'], ['Kama', 1, 'KaufmanAdaptiveMovingAverage'], ['Hull', 4, 'HullMovingAverage'], ['Alma', 9, 'ArnaudLegouxMovingAverage']];
    for (const [type, period, className] of cases) {
      expect(L.MovingAverageTypeExtensions.asIndicator(L.MovingAverageType[type], period).constructor.name, type).toBe(className);
      expect(L.MovingAverageTypeExtensions.asIndicator(L.MovingAverageType[type], '', period).constructor.name, `${type} with a name`).toBe(className);
    }
    expect(L.MovingAverageTypeExtensions.asIndicator(L.MovingAverageType.Zlema, '', 9).constructor.name).toBe('ZeroLagExponentialMovingAverage');
    expect(L.MovingAverageTypeExtensions.asIndicator(L.MovingAverageType.MGD, '', 9).constructor.name).toBe('McGinleyDynamic');
  });
});

describe('values LEAN asserts inline', () => {
  test('LogReturnTests.LOGRComputesCorrectly', () => {
    const period = 4;
    const logr = new L.LogReturn(period);
    const data = [1, 10, 100, 1000, 10000, 1234, 56789];
    data.forEach((datum, i) => {
      const value0 = i < period ? data[0] : data[i - period];
      logr.update(addSeconds(today, i), datum);
      expect(logr.current.value).toBeCloseTo(Math.log(datum / value0), 10);
    });
  });
  test('MaximumTests.ComputesCorrectlyMaximum and ResetsProperlyMaximum, MinimumTests.ResetsProperlyMinimum', () => {
    const period = 5;
    const max = new L.Maximum(period);
    expect(max.current.value).toBe(0);
    for (let i = 0; i < period; i++) { max.update(addDays(today, i), i); expect(max.current.value).toBe(i); expect(max.periodsSinceMaximum).toBe(0); }
    for (let i = 0; i < period; i++) { max.update(addDays(today, period + i), period - i - 1); expect(max.current.value).toBe(period - 1); expect(max.periodsSinceMaximum).toBe(i); }
    expect(max.period).toBe(max.periodsSinceMaximum + 1);
    const m3 = new L.Maximum(3);
    m3.update(today, 1); m3.update(addSeconds(today, 1), 2); m3.update(addSeconds(today, 2), 1);
    expect(m3.isReady).toBe(true);
    m3.reset();
    expect(m3.periodsSinceMaximum).toBe(0);
    expectDefaultState(m3, 'Maximum');
    const min = new L.Minimum(3);
    min.update(today, 1); min.update(addSeconds(today, 1), 2); min.update(addSeconds(today, 2), 1);
    expect(min.isReady).toBe(true);
    min.reset();
    expect(min.periodsSinceMinimum).toBe(0);
    expectDefaultState(min, 'Minimum');
  });
  test('WindowIdentityTests.WindowIdentityComputesCorrectly and VolumeWeightedAveragePriceIndicatorTests.VwapComputesCorrectly', () => {
    const data = [1, 10, 100, 1000, 10000, 1234, 56789];
    const identity = new L.WindowIdentity(4);
    data.forEach((datum, i) => { identity.update(new L.IndicatorDataPoint(addSeconds(today, i), datum)); expect(identity.current.value).toBe(datum); });
    const vwap = new L.VolumeWeightedAveragePriceIndicator(4);
    const seen = [];
    data.forEach((datum, i) => {
      seen.push(datum);
      vwap.update(new L.TradeBar(addSeconds(today, i), spy, datum, datum, datum, datum, 100));
      const window = seen.slice(-4);
      expect(vwap.current.value).toBeCloseTo(window.reduce((a, b) => a + b, 0) / window.length, 9);
    });
  });
  test('StandardDeviationTests.ResetsProperlyStandardDeviation', () => {
    const std = new L.StandardDeviation(3);
    std.update(today, 1); std.update(addSeconds(today, 1), 5); std.update(addSeconds(today, 2), 1);
    expect(std.isReady).toBe(true);
    std.reset();
    expectDefaultState(std, 'StandardDeviation');
  });
  test('IndicatorExtensionsTests.MultiChainSMA, EMA, MAX, MIN: a delay of an identity, then a chain', () => {
    const chains = { sma: (d) => L.IndicatorExtensions.sma(d, 2), ema: (d) => L.IndicatorExtensions.ema(d, 2, 1), max: (d) => L.IndicatorExtensions.max(d, 2), min: (d) => L.IndicatorExtensions.min(d, 2) };
    for (const [name, make] of Object.entries(chains)) {
      const identity = new L.Identity('identity');
      const delay = new L.Delay(2);
      const chained = make(L.IndicatorExtensions.of(delay, identity));
      identity.update(addSeconds(today, 0), 1);
      expect([identity.isReady, delay.isReady, chained.isReady], `${name} after 1`).toEqual([true, false, false]);
      identity.update(addSeconds(today, 1), 2);
      expect([identity.isReady, delay.isReady, chained.isReady], `${name} after 2`).toEqual([true, false, false]);
      identity.update(addSeconds(today, 2), 3);
      expect([identity.isReady, delay.isReady, chained.isReady], `${name} after 3`).toEqual([true, true, false]);
      identity.update(addSeconds(today, 3), 4);
      expect([identity.isReady, delay.isReady, chained.isReady], `${name} after 4`).toEqual([true, true, true]);
      if (name === 'sma') expect(chained.current.value).toBe(1.5);
    }
  });
  test('TimeSeriesIndicatorTests: DifferenceSeries, InverseDifferencedSeries, LaggedSeries, CumulativeSum', () => {
    const evenOdd = (even = 1, odd = 2, len = 100) => Array.from({ length: len }, (_, i) => (i % 2 === 0 ? even : odd));
    const sum = (xs) => Array.from(xs, Number).reduce((a, b) => a + b, 0);
    const [differenced, heads] = L.TimeSeriesIndicator.differenceSeries(1, evenOdd(), null);
    expect(sum(differenced)).toBe(-1);
    expect(sum(L.TimeSeriesIndicator.inverseDifferencedSeries(differenced, heads))).toBe(sum(evenOdd()));
    const lags = L.TimeSeriesIndicator.laggedSeries(1, evenOdd(0, 1));
    expect(sum(evenOdd(0, 1))).toBe(50);
    expect(sum(Array.from(lags).flatMap((row) => Array.from(row, Number)))).toBe(49);
    const sums = L.TimeSeriesIndicator.cumulativeSum(evenOdd(0, 1, 50));
    expect(sum(evenOdd(0, 1, 50))).toBe(25);
    expect(sum(sums)).toBe(625);
  });
});

describe('IndicatorBase (IndicatorTests) and the history window', () => {
  test('NameSaves, EqualsMethodShouldNotThrowExceptions', () => {
    const target = new L.Identity('name');
    expect(target.name).toBe('name');
    expect(target.equals(new Error(''))).toBe(false);
    expect(target.equals(target)).toBe(true);
  });
  test('SortsTheSameAsDecimalDescending and Ascending: CompareTo orders indicators by value', () => {
    const count = 100;
    const targets = Array.from({ length: count }, (_, i) => new L.Identity(String(i)));
    targets.forEach((t, i) => t.update(today, i));
    const descending = [...targets].sort((a, b) => b.compareTo(a));
    descending.forEach((t, i) => expect(t.current.value).toBe(count - 1 - i));
    const ascending = [...targets].sort((a, b) => a.compareTo(b));
    ascending.forEach((t, i) => expect(t.current.value).toBe(i));
  });
  test('IndicatorMustBeEqualToItself: every indicator with a (period) constructor equals itself and not a twin', () => {
    let counted = 0;
    for (const type of concreteIndicatorTypes()) {
      if (type.ns.endsWith('CandlestickPatterns')) continue;
      let instance;
      try { instance = new L[type.name](10); } catch { continue; }
      counted++;
      expect(instance.equals(instance), type.name).toBe(true);
      expect(instance.equals(new L[type.name](10)), `${type.name} against a twin`).toBe(false);
    }
    expect(counted).toBeGreaterThan(40);
  });
  test('IndicatorKeepsHistory: the window of 2, 5 and 10 points read by index and by iteration', () => {
    for (const historyWindow of [2, 5, 10]) {
      const indicator = new L.Identity('Test indicator');
      indicator.window.size = historyWindow;
      const points = [];
      const referenceDate = dateTime(2023, 6, 12, 9);
      for (let i = 0; i < 100; i++) {
        if (i === 0) {
          expect(isMinValue(indicator.current.time)).toBe(true);
          expect(indicator[0].value).toBe(0);
        } else {
          const time = minutes(referenceDate, i);
          indicator.update(time, i);
          expect(indicator.current.value).toBe(i);
          expect(indicator.current.time.getTime()).toBe(time.getTime());
          expect(indicator[0].value).toBe(i);
        }
        points.unshift({ value: indicator[0].value, time: indicator[0].time.getTime() });
        const startIndex = Math.max(0, i - historyWindow + 1);
        for (let j = startIndex; j <= i; j++) { const p = indicator[i - j]; expect(p.value, `window ${historyWindow} at ${i}`).toBe(points[i - j].value); expect(p.time.getTime()).toBe(points[i - j].time); }
        const count = i - startIndex < historyWindow ? i - startIndex + 1 : historyWindow;
        expect([...indicator].map((p) => p.value)).toEqual(points.slice(0, count).map((p) => p.value));
      }
    }
  });
  test('HistoryWindowIsCorrectlyReset: the size stays, the count is one default point, [1] is null', () => {
    const indicator = new L.Identity('Test indicator');
    indicator.window.size = 20;
    const referenceDate = dateTime(2023, 6, 12, 9);
    for (let i = 1; i < 20; i++) indicator.update(minutes(referenceDate, i - 1), i);
    expect(indicator.window.count).toBe(20);
    indicator.reset();
    expect(indicator.window.size).toBe(20);
    expect(indicator.window.count).toBe(1);
    expect(indicator[0].value).toBe(0);
    expect(isMinValue(indicator[0].time)).toBe(true);
    expect(indicator[1] == null).toBe(true);
  });
});

describe('RollingWindow in full (RollingWindowTests)', () => {
  // the C# tests use RollingWindow<int>, whose empty slots read default(int), 0; the JavaScript RollingWindow closes RollingWindow<object>,
  // whose empty slots are null
  const EMPTY = null;
  const fill = (window, values) => { for (const v of values) window.add(v); return window; };
  const contents = (window) => Array.from(window, Number);
  test('ResizedFromZero, NewWindowIsEmpty, NotFullRollingWindowNegativeIndex', () => {
    const zero = new L.RollingWindow(0);
    expect([zero.count, zero.size]).toEqual([0, 0]);
    zero.size = 1;
    zero.add(10);
    expect([zero.count, zero.size, zero[0], zero[-1]]).toEqual([1, 1, 10, 10]);
    const fresh = new L.RollingWindow(1);
    expect([fresh.size, fresh.count, fresh.samples, fresh.isReady]).toEqual([1, 0, 0, false]);
    const w = fill(new L.RollingWindow(3), [10, 20]);
    expect([w[0], w[-2], w[1], w[-1], w[2], w[-3]]).toEqual([20, 20, 10, 10, EMPTY, EMPTY]);
    fill(w, [30, 40]);
    expect([w[0], w[-3], w[2], w[-1]]).toEqual([40, 40, 20, 20]);
    expect([w.isReady, w.size, w.count, w.samples]).toEqual([true, 3, 3, 4]);
  });
  test('RetrievesNonZeroIndexProperlyAfterReset', () => {
    const w = new L.RollingWindow(3);
    const round = () => {
      w.add(0); expect([w.count, w[0]]).toEqual([1, 0]);
      w.add(1); expect([w.count, w[1], w[0]]).toEqual([2, 0, 1]);
      w.add(2); expect([w.count, w[2], w[1], w[0]]).toEqual([3, 0, 1, 2]);
      w.add(3); expect([w.count, w[2], w[1], w[0]]).toEqual([3, 1, 2, 3]);
    };
    round();
    w.reset();
    round();
  });
  test('DoesNotThrowWhenIndexIsNegative, WindowCanBeIndexedOutsideCount, WindowCanBeIndexedOutsideSizeAndGetsResized, NewElementsHaveDefaultValuesWhenResizingUp', () => {
    const one = new L.RollingWindow(1);
    expect(() => one[-1]).not.toThrow();
    const ten = fill(new L.RollingWindow(10), [0, 1, 2, 3, 4]);
    expect(ten.count).toBe(5);
    for (let i = ten.count; i < ten.size; i++) { expect(ten[i]).toBe(EMPTY); expect(ten.size).toBe(10); }
    const grows = new L.RollingWindow(10);
    for (let i = 10; i < 20; i++) { expect(grows[i]).toBe(EMPTY); expect(grows.size).toBe(i + 1); }
    const oldSize = grows.size;
    grows.size = grows.size + 10;
    for (let i = oldSize; i < grows.size; i++) expect(grows[i]).toBe(EMPTY);
    const up = new L.RollingWindow(10);
    up.size = 20;
    for (let i = 10; i < 20; i++) expect(up[i]).toBe(EMPTY);
  });
  test('known limitation (WindowCanBeIndexedOutsideCountUsingSetter, SetterThrowsForInvalidNegativeIndices): window[i] = v is a JavaScript property, not the indexer', () => {
    // the bridge reads `window[i]` through the managed indexer (as Python does) but an assignment stays on the proxy object: the
    // managed window does not see it. Pinned as it stands; the C# setter tests have no JavaScript form
    const w = fill(new L.RollingWindow(3), [1, 2]);
    w[0] = 5;
    expect(Object.prototype.hasOwnProperty.call(w, '0')).toBe(true);
    expect(w.count).toBe(2);
    expect(Array.from(w, Number)).toEqual([2, 1]);
    w[5] = 7;
    expect(w.size, 'the managed window was not resized').toBe(3);
  });
  test('NegativeIndexThrowsWhenExceedingWindowSize and MixedPositiveAndNegativeIndexBehavior', () => {
    const w = fill(new L.RollingWindow(3), [10, 20, 30]);
    expect([w[-1], w[-2], w[-3]]).toEqual([10, 20, 30]);
    // an index the indexer refuses (C#: ArgumentOutOfRangeException) reads as undefined through the bridge
    expect(w[-4]).toBeUndefined();
    expect(w[-5]).toBeUndefined();
    const four = fill(new L.RollingWindow(4), [10, 20, 30, 40]);
    for (let i = 0; i < 4; i++) expect(four[i]).toBe(four[-(4 - i)]);
    for (const index of [-5, -10, -2147483648]) expect(four[index], String(index)).toBeUndefined();
  });
  test('HistoryWindowResizingDown keeps the newest values, below and above the count', () => {
    const w = fill(new L.RollingWindow(20), Array.from({ length: 20 }, (_, i) => i));
    w.size = 10;
    expect([w.size, w.count]).toEqual([10, 10]);
    expect(contents(w)).toEqual([19, 18, 17, 16, 15, 14, 13, 12, 11, 10]);
    const sparse = fill(new L.RollingWindow(20), [0, 1, 2, 3, 4]);
    sparse.size = 10;
    expect([sparse.size, sparse.count]).toEqual([10, 5]);
    expect(contents(sparse)).toEqual([4, 3, 2, 1, 0]);
  });
  test('ResizeFromOverwrittenWindowPreservesNewestElements, AddAfterGrowingOverwrittenWindowKeepsNewestFirstOrder, MultipleResizesOnOverwrittenWindowPreserveElementOrder', () => {
    for (const [initialSize, totalAdds, newSize, expected] of [[2, 3, 5, [3, 2]], [5, 7, 3, [7, 6, 5]], [3, 6, 2, [6, 5]], [3, 6, 5, [6, 5, 4]]]) {
      const w = fill(new L.RollingWindow(initialSize), Array.from({ length: totalAdds }, (_, i) => i + 1));
      w.size = newSize;
      expected.forEach((v, i) => expect(w[i], `${initialSize}/${totalAdds}/${newSize}`).toBe(v));
    }
    for (const growByIndexerRead of [false, true]) {
      const w = fill(new L.RollingWindow(3), [1, 2, 3, 4]);
      expect(contents(w)).toEqual([4, 3, 2]);
      if (growByIndexerRead) expect(w[4]).toBe(EMPTY); else w.size = 5;
      expect(w.size).toBe(5);
      expect(contents(w)).toEqual([4, 3, 2]);
      w.add(5);
      expect(contents(w)).toEqual([5, 4, 3, 2]);
      w.add(6); w.add(7);
      expect(contents(w)).toEqual([7, 6, 5, 4, 3]);
      expect(w.mostRecentlyRemoved).toBe(2);
    }
    const m = fill(new L.RollingWindow(5), [1, 2, 3, 4, 5, 6, 7]);
    m.size = 3;
    expect([m[0], m[1], m[2]]).toEqual([7, 6, 5]);
    m.size = 10;
    expect([m[0], m[1], m[2]]).toEqual([7, 6, 5]);
    for (let i = 8; i <= 17; i++) m.add(i);
    expect([m[0], m[1], m[2], m[9]]).toEqual([17, 16, 15, 8]);
  });
});

describe('Session (SessionTests): a daily bar built from intraday bars on the exchange calendar', () => {
  const exchangeHours = L.MarketHoursDatabase.fromDataFolder().getExchangeHours(spy.id.market, spy, spy.securityType);
  const session = (size) => new L.Session(L.TickType.Trade, exchangeHours, spy, size);
  test('EndTimeDoesNotOverflowWhenAccessedBeforeFirstUpdate', () => {
    const s = session(3);
    expect(() => s.endTime).not.toThrow();
    s.update(new L.TradeBar(dateTime(2025, 8, 25, 10), spy, 100, 101, 99, 100, 1000, L.TimeSpan.fromHours(1)));
    expect(s.endTime.getTime()).toBe(dateTime(2025, 8, 26).getTime());
    expect([s.open, s.high, s.low, s.close, s.volume]).toEqual([100, 101, 99, 100, 1000]);
  });
  test('AddMethodPreservesPreviousValuesInSessionWindow', () => {
    for (const initialSize of [0, 1, 2]) {
      const s = session(initialSize);
      s.size = 2;
      let date = dateTime(2025, 8, 25);
      s.update(new L.TradeBar(new Date(date.getTime() + 12 * 3_600_000), spy, 100, 101, 99, 100, 1000, L.TimeSpan.fromHours(1)));
      s.update(new L.TradeBar(new Date(date.getTime() + 13 * 3_600_000), spy, 101, 102, 100, 101, 1100, L.TimeSpan.fromHours(1)));
      expect([s[0].open, s[0].high, s[0].low, s[0].close, s[0].volume]).toEqual([100, 102, 99, 101, 2100]);
      date = addDays(date, 1);
      s.scan(date);
      s.update(new L.TradeBar(new Date(date.getTime() + 12 * 3_600_000), spy, 200, 201, 199, 200, 2000, L.TimeSpan.fromHours(1)));
      s.update(new L.TradeBar(new Date(date.getTime() + 13 * 3_600_000), spy, 300, 301, 299, 300, 3100, L.TimeSpan.fromHours(1)));
      expect([s[0].open, s[0].high, s[0].low, s[0].close, s[0].volume]).toEqual([200, 301, 199, 300, 5100]);
      expect([s[1].open, s[1].high, s[1].low, s[1].close, s[1].volume]).toEqual([100, 102, 99, 101, 2100]);
    }
  });
  test('ManualDailyBarUpdateProducesOneConsolidationPerBar', () => {
    const barCount = 20;
    const s = new L.Session(L.TickType.Trade, exchangeHours, spy, barCount + 1);
    let barDate = dateTime(2025, 9, 2, 9, 30);
    for (let i = 0; i < barCount; i++) {
      s.update(new L.TradeBar(barDate, spy, 100 + i, 101 + i, 99 + i, 100 + i, 1000, L.Time.oneDay));
      barDate = addDays(barDate, 1);
      while (!exchangeHours.isDateOpen(barDate, false)) barDate = addDays(barDate, 1);
    }
    expect(s.samples).toBe(barCount);
  });
  test('GapDayDataPreservesCorrectTimestampAndContent', () => {
    const s = new L.Session(L.TickType.Trade, exchangeHours, spy, 5);
    const [sep2, sep4, sep5] = [dateTime(2025, 9, 2, 9, 30), dateTime(2025, 9, 4, 9, 30), dateTime(2025, 9, 5, 9, 30)];
    s.update(new L.TradeBar(sep2, spy, 100, 110, 90, 105, 1000, L.Time.oneDay));
    s.update(new L.TradeBar(sep4, spy, 200, 210, 190, 205, 2000, L.Time.oneDay));
    s.update(new L.TradeBar(sep5, spy, 300, 310, 290, 305, 3000, L.Time.oneDay));
    expect(s[1].time.getTime()).toBe(dateTime(2025, 9, 4).getTime());
    expect(s[1].open).toBe(200);
    expect(s[2].time.getTime()).toBe(dateTime(2025, 9, 2).getTime());
    expect(s[2].open).toBe(100);
  });
});

describe('option Greeks on the expiration day (Delta, Gamma, Theta, Vega, Rho, ImpliedVolatility tests)', () => {
  const expiration = dateTime(2024, 12, 6);
  const cases = [[0.5, 470, 'Put', 0], [0.5, 470, 'Put', 5], [0.5, 470, 'Put', 10], [0.5, 470, 'Put', 15], [15, 450, 'Call', 0], [15, 450, 'Call', 5], [15, 450, 'Call', 10], [0.5, 450, 'Call', 15]];
  const greeks = {
    Delta: (symbol) => new L.Delta(symbol, 0.0403, 0.0, null, L.OptionPricingModelType.BinomialCoxRossRubinstein, L.OptionPricingModelType.BlackScholes),
    Gamma: (symbol) => new L.Gamma(symbol, 0.0403, 0.0, null, L.OptionPricingModelType.BinomialCoxRossRubinstein, L.OptionPricingModelType.BlackScholes),
    Theta: (symbol) => new L.Theta(symbol, 0.0403, 0.0, null, L.OptionPricingModelType.BinomialCoxRossRubinstein, L.OptionPricingModelType.BlackScholes),
    Vega: (symbol) => new L.Vega(symbol, 0.053, 0.0153, null, L.OptionPricingModelType.BinomialCoxRossRubinstein, L.OptionPricingModelType.BlackScholes),
    Rho: (symbol) => new L.Rho(symbol, 0.053, 0.0153, null, L.OptionPricingModelType.BinomialCoxRossRubinstein, L.OptionPricingModelType.BlackScholes),
    ImpliedVolatility: (symbol) => new L.ImpliedVolatility(symbol, 0.053, 0.0153, null, L.OptionPricingModelType.BlackScholes),
  };
  for (const [name, make] of Object.entries(greeks)) {
    test(`${name}Tests.CanComputeOnExpirationDate: a value on the day the option expires, hours after the date too`, () => {
      for (const [price, spot, right, hours] of cases) {
        const symbol = L.QCSymbol.createOption('SPY', L.Market.USA, L.OptionStyle.American, L.OptionRight[right], 450, expiration);
        const indicator = make(symbol);
        const time = new Date(expiration.getTime() + hours * 3_600_000);
        expect(indicator.update(new L.IndicatorDataPoint(symbol, time, price)), `${right} ${hours}h: not ready after the option price`).toBe(false);
        expect(indicator.update(new L.IndicatorDataPoint(symbol.underlying, time, spot)), `${right} ${hours}h: ready after the spot`).toBe(true);
        expect(indicator.current.value, `${right} ${hours}h`).not.toBe(0);
      }
    });
  }
  test('GammaTests.CanComputeOnExpirationDate with a European option priced by Black-Scholes', () => {
    for (const [price, spot, right, hours] of [[0.5, 470, 'Put', 0], [0.5, 470, 'Put', 15], [0.5, 450, 'Call', 0], [0.5, 450, 'Call', 15]]) {
      const symbol = L.QCSymbol.createOption('SPY', L.Market.USA, L.OptionStyle.European, L.OptionRight[right], 450, expiration);
      const gamma = new L.Gamma(symbol, 0.0403, 0.0, null, L.OptionPricingModelType.BlackScholes, L.OptionPricingModelType.BlackScholes);
      const time = new Date(expiration.getTime() + hours * 3_600_000);
      expect(gamma.update(new L.IndicatorDataPoint(symbol, time, price))).toBe(false);
      expect(gamma.update(new L.IndicatorDataPoint(symbol.underlying, time, spot))).toBe(true);
      expect(gamma.current.value, `${right} ${hours}h`).not.toBe(0);
    }
  });
  test('DeltaTests.IVAndDeltaAreNonZeroForPMSettledIndexOptionOnExpirationDay: a weekly SPX option on its third Friday', () => {
    const spx = L.QCSymbol.create('SPX', L.SecurityType.Index, L.Market.USA);
    const thirdFriday = dateTime(2016, 2, 19);
    const spxw = L.QCSymbol.createOption(spx, 'SPXW', L.Market.USA, L.OptionStyle.European, L.OptionRight.Call, 1900, thirdFriday);
    const delta = new L.Delta(spxw, 0.005, 0.02, null, L.OptionPricingModelType.BlackScholes, L.OptionPricingModelType.BlackScholes);
    const time = dateTime(2016, 2, 19, 10);
    delta.update(new L.IndicatorDataPoint(spxw, time, 20));
    delta.update(new L.IndicatorDataPoint(spxw.underlying, time, 1900));
    expect(delta.isReady).toBe(true);
    expect(delta.impliedVolatility.current.value).toBeGreaterThan(0);
    expect(delta.current.value).toBeGreaterThan(0);
  });
  test('ImpliedVolatilityTests.SetSmoothingFunction: the mirror contract smooths the volatility until a JavaScript function replaces the smoothing', () => {
    const reference = dateTime(2023, 8, 1, 10);
    for (const [price, mirrorPrice, spot, right, expiry, refIV1, refIV2] of [[23.753, 27.651, 450, 'Call', 60, 0.309, 0.309], [33.928, 5.564, 470, 'Call', 60, 0.191, 0.279], [47.701, 10.213, 430, 'Put', 60, 0.247, 0.545]]) {
      const symbol = L.QCSymbol.createOption('SPY', L.Market.USA, L.OptionStyle.American, L.OptionRight[right], 450, addDays(reference, expiry));
      const mirror = L.QCSymbol.createOption('SPY', L.Market.USA, L.OptionStyle.American, right === 'Call' ? L.OptionRight.Put : L.OptionRight.Call, 450, addDays(reference, expiry));
      const iv = new L.ImpliedVolatility(symbol, 0.053, 0.0153, mirror, L.OptionPricingModelType.BlackScholes);
      iv.update(new L.IndicatorDataPoint(symbol, reference, price));
      iv.update(new L.IndicatorDataPoint(mirror, reference, mirrorPrice));
      iv.update(new L.IndicatorDataPoint(symbol.underlying, reference, spot));
      expect(iv.current.value, `${right} smoothed`).toBeCloseTo(refIV1, 2);
      iv.setSmoothingFunction((own, mirrorIv) => own);
      const later = new Date(reference.getTime() + 1);
      iv.update(new L.IndicatorDataPoint(symbol, later, price));
      iv.update(new L.IndicatorDataPoint(mirror, later, mirrorPrice));
      iv.update(new L.IndicatorDataPoint(symbol.underlying, later, spot));
      expect(Math.abs(iv.current.value - refIV2), `${right} own volatility`).toBeLessThanOrEqual(0.0035);
    }
  });
});
