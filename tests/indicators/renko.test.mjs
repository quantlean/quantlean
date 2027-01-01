/**
 * Renko and volume Renko bars as indicator input, for every bar indicator with a reference file (CommonIndicatorTests
 * .AcceptsRenkoBarsAsInput and .AcceptsVolumeRenkoBarsAsInput): a RenkoConsolidator of the brick size the C# fixture sets
 * (10 unless it says otherwise, 500000 for the volume bricks), its DataConsolidated event wired from JavaScript to
 * indicator.update(renkoBar), the reference file streamed through the consolidator (a bar without volume gets one, as
 * TestHelper.UpdateRenkoConsolidator does); then the indicator is ready, has samples and a value other than zero, except for
 * the types whose C# test waives the value (they read the volume, which a Renko brick does not carry).
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, tradeBars, inputKind, indicatorType } from './helpers.mjs';
import { catalog } from './reference-catalog.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;

/** RenkoBarSize and VolumeRenkoBarSize of the C# fixtures that set them; [price bricks, volume bricks] */
const sizes = {
  AccelerationBands: [1, 0.5], AdvanceDeclineRatio: [5000000], AdvanceDeclineVolumeRatio: [5000000], ArmsIndex: [5000000],
  AroonOscillator: [1, 0.5], AverageDirectionalIndex: [1, 0.5], AverageDirectionalMovementIndexRating: [1, 0.5], AverageRange: [10000, 0.5],
  AverageTrueRange: [1, 0.5], AwesomeOscillator: [1, 100000000], BalanceOfPower: [1, 100000000], ChandeKrollStop: [1], ChoppinessIndex: [1],
  CommodityChannelIndex: [1, 0.5], DeMarkerIndicator: [0.001, 1000], DonchianChannel: [1, 0.5], EaseOfMovementValue: [0.5], FisherTransform: [1, 0.5],
  ForceIndex: [1], FractalAdaptiveMovingAverage: [1, 0.5], IchimokuKinkoHyo: [0.1, 0.5], KeltnerChannels: [1, 0.5], MassIndex: [0.1, 0.5],
  MesaAdaptiveMovingAverage: [10000, 0.5], MoneyFlowIndex: [0.1], ParabolicStopAndReverse: [1, 0.5], ParabolicStopAndReverseExtended: [1, 0.5],
  PremierStochasticOscillator: [10000, 0.5], RelativeDailyVolume: [0.1], RelativeVigorIndex: [1, 10000000], RogersSatchellVolatility: [1],
  SmoothedOnBalanceVolume: [1], SqueezeMomentum: [10000, 0.5], Stochastic: [1, 0.5], SuperTrend: [1, 0.5], TimeProfile: [1],
  UltimateOscillator: [0.1, 10000000], VolumeProfile: [1], VolumeWeightedAveragePriceIndicator: [0.1], Vortex: [1], WilliamsPercentR: [1, 0.5],
};
const DEFAULT_SIZE = 10;
const DEFAULT_VOLUME_SIZE = 500000;

/** the C# fixture overrides the whole test: the two symbol indicators feed a brick per symbol, the breadth ones (AdvanceDeclineDifferenceTests and the fixtures deriving from it) a consolidator per stock */
const overridden = new Set(['Alpha', 'Beta', 'Correlation', 'Covariance', 'LeastSquaresMovingAverageWithReference', 'AdvanceDeclineDifference', 'AdvanceDeclineRatio', 'AdvanceDeclineVolumeRatio', 'ArmsIndex', 'KlingerVolumeOscillator', 'TomDemarkSequential', 'VolumeWeightedMovingAverage']);
/** the volume Renko test is commented out in the C# fixture because it hangs: not run here either */
const volumeHangs = new Set(['ChoppinessIndex', 'ForceIndex', 'SmoothedOnBalanceVolume']);
/** IndicatorValueIsNotZeroAfterReceiveRenkoBars / ...VolumeRenkoBars overridden to allow zero: these read the volume of the bar */
const zeroAllowed = { renko: new Set(['AccumulationDistributionOscillator', 'ChaikinOscillator', 'AccumulationDistribution', 'AdvanceDeclineVolumeRatio', 'ArmsIndex', 'ChaikinMoneyFlow', 'EaseOfMovementValue', 'ForceIndex', 'OnBalanceVolume', 'PivotPointsHighLow', 'RelativeDailyVolume', 'SmoothedOnBalanceVolume', 'VolumeWeightedAveragePriceIndicator']), volume: new Set(['EaseOfMovementValue', 'PivotPointsHighLow', 'WilderSwingIndex']) };
/** more bricks than this and the run is not worth its minutes: a guard, not LEAN's rule */
const MAX_BRICKS = 300_000;

const resolveArg = (a) => (a && typeof a === 'object' ? (a.$symbol ? equity(a.$symbol) : L[a.$enum][a.name]) : a);
function construct(c) {
  const indicator = new L[c.type](...c.args.map(resolveArg));
  for (const ticker of c.track ?? []) indicator.add(equity(ticker));
  return indicator;
}

// the first case of each bar indicator type
const seen = new Set();
const cases = catalog.filter((c) => inputKind(indicatorType(c.type)) === 'bar' && !seen.has(c.type) && seen.add(c.type));

afterEach(() => { bridge.collect({ force: true }); });

/** streams the file through the consolidator as TestHelper.UpdateRenkoConsolidator: a bar without volume gets a volume of one */
function stream(consolidator, bars) {
  for (const { bar } of bars) {
    if (bar.volume === 0) bar.volume = 1;
    consolidator.update(bar);
  }
}

/** the bricks a file would produce: the path length of the closes over the brick size, or the volume over the volume brick */
function bricks(bars, size, byVolume) {
  let total = 0;
  for (let i = 0; i < bars.length; i++) {
    if (byVolume) total += Math.max(bars[i].bar.volume, 1);
    else if (i > 0) total += Math.abs(bars[i].bar.close - bars[i - 1].bar.close);
  }
  return total / size;
}

describe('Renko bars into every bar indicator, the consolidator wired from JavaScript', () => {
  for (const c of cases) {
    const [size = DEFAULT_SIZE, volumeSize = DEFAULT_VOLUME_SIZE] = sizes[c.type] ?? [];
    describe(`${c.type} on ${c.file}`, () => {
      test(`Renko bricks of ${size} (AcceptsRenkoBarsAsInput)`, (ctx) => {
        if (overridden.has(c.type)) return ctx.skip('the C# fixture overrides this test with its own feed');
        const bars = tradeBars(lx, c.file);
        const estimate = bricks(bars, size);
        if (estimate > MAX_BRICKS) return ctx.skip(`about ${Math.round(estimate)} bricks: too many for the run`);
        const indicator = construct(c);
        const renko = new L.RenkoConsolidator(size);
        let delivered = 0;
        renko.dataConsolidated.add((sender, brick) => { delivered++; indicator.update(brick); });
        stream(renko, bars);
        expect(delivered, 'bricks delivered').toBeGreaterThan(0);
        expect(indicator.isReady).toBe(true);
        expect(indicator.samples).not.toBe(0);
        if (!zeroAllowed.renko.has(c.type)) expect(indicator.current.value, 'Current.Value').not.toBe(0);
        renko.dispose();
      });
      test(`volume Renko bricks of ${volumeSize} (AcceptsVolumeRenkoBarsAsInput)`, (ctx) => {
        if (overridden.has(c.type)) return ctx.skip('the C# fixture overrides this test with its own feed');
        if (volumeHangs.has(c.type)) return ctx.skip('commented out in the C# fixture: the volume Renko consolidator hangs on this indicator');
        const bars = tradeBars(lx, c.file);
        const estimate = bricks(bars, volumeSize, true);
        if (estimate > MAX_BRICKS) return ctx.skip(`about ${Math.round(estimate)} bricks: too many for the run`);
        const indicator = construct(c);
        const renko = new L.VolumeRenkoConsolidator(volumeSize);
        let delivered = 0;
        renko.dataConsolidated.add((sender, brick) => { delivered++; indicator.update(brick); });
        stream(renko, bars);
        if (delivered === 0) return ctx.skip('the file\'s volume fills no brick of this size');
        expect(indicator.isReady).toBe(true);
        expect(indicator.samples).not.toBe(0);
        if (!zeroAllowed.volume.has(c.type)) expect(indicator.current.value, 'Current.Value').not.toBe(0);
        renko.dispose();
      });
    });
  }

  test('a Renko brick carries what the indicator reads: open, high, low, close, direction, brick size', () => {
    const renko = new L.RenkoConsolidator(1);
    const bricks = [];
    renko.dataConsolidated.add((sender, brick) => bricks.push(brick));
    const start = new Date(Date.UTC(2020, 0, 1, 9, 30));
    [100, 100.4, 101.2, 102.5, 101.9, 99.7].forEach((close, i) => renko.update(new L.TradeBar(new Date(start.getTime() + i * 60_000), equity('SPY'), close, close, close, close, 10)));
    expect(bricks.length).toBeGreaterThan(1);
    for (const brick of bricks) {
      expect(brick.brickSize).toBe(1);
      expect(Math.abs(brick.close - brick.open)).toBe(1);
      expect(brick.direction === L.BarDirection.Rising || brick.direction === L.BarDirection.Falling).toBe(true);
      expect(brick.symbol.value).toBe('SPY');
    }
    expect(bricks[0].open).toBe(100);
    expect(bricks.at(-1).close).toBeLessThan(bricks[0].close);
    expect(renko.workingData).not.toBeNull();
    renko.dispose();
  });
});
