/**
 * Every candlestick pattern of QuantConnect.Indicators.CandlestickPatterns against LEAN's reference files (TA-Lib's output for
 * SPY, EWZ and EURUSD, Tests/Indicators/CandlestickPatterns/CandlestickPatternTests.cs): the pattern constructed and fed
 * TradeBars from JavaScript signals exactly what the column says (the file holds ±100, the indicator ±1), signals the same after a
 * reset, returns to the default state, and is ready exactly at its warm-up period.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, tradeBars, compareWithColumn, expectDefaultState, concreteIndicatorTypes, dateTime, addDays } from './helpers.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;
const files = ['spy_candle_patterns.txt', 'ewz_candle_patterns.txt', 'eurusd_candle_patterns.txt'];

/** the pattern, its column and the files it is compared on (CandlestickPatternTests.PatternTestParameters) */
const patterns = [
  ['TwoCrows', 'CDL2CROWS'], ['ThreeBlackCrows', 'CDL3BLACKCROWS'], ['ThreeInside', 'CDL3INSIDE'], ['ThreeLineStrike', 'CDL3LINESTRIKE'],
  ['ThreeOutside', 'CDL3OUTSIDE'], ['ThreeStarsInSouth', 'CDL3STARSINSOUTH'], ['ThreeWhiteSoldiers', 'CDL3WHITESOLDIERS'], ['AbandonedBaby', 'CDLABANDONEDBABY'],
  ['AdvanceBlock', 'CDLADVANCEBLOCK'], ['BeltHold', 'CDLBELTHOLD'], ['Breakaway', 'CDLBREAKAWAY'], ['ClosingMarubozu', 'CDLCLOSINGMARUBOZU'],
  ['ConcealedBabySwallow', 'CDLCONCEALBABYSWALL'], ['Counterattack', 'CDLCOUNTERATTACK'], ['DarkCloudCover', 'CDLDARKCLOUDCOVER'], ['Doji', 'CDLDOJI'],
  ['DojiStar', 'CDLDOJISTAR'], ['DragonflyDoji', 'CDLDRAGONFLYDOJI'], ['Engulfing', 'CDLENGULFING'], ['EveningDojiStar', 'CDLEVENINGDOJISTAR'],
  ['EveningStar', 'CDLEVENINGSTAR'], ['GapSideBySideWhite', 'CDLGAPSIDESIDEWHITE'], ['GravestoneDoji', 'CDLGRAVESTONEDOJI'], ['Hammer', 'CDLHAMMER'],
  ['HangingMan', 'CDLHANGINGMAN'], ['Harami', 'CDLHARAMI'], ['HaramiCross', 'CDLHARAMICROSS'], ['HighWaveCandle', 'CDLHIGHWAVE', (f) => f.includes('ewz')],
  ['Hikkake', 'CDLHIKKAKE'], ['HikkakeModified', 'CDLHIKKAKEMOD', (f) => f.includes('spy')], ['HomingPigeon', 'CDLHOMINGPIGEON'], ['IdenticalThreeCrows', 'CDLIDENTICAL3CROWS'],
  ['InNeck', 'CDLINNECK'], ['InvertedHammer', 'CDLINVERTEDHAMMER'], ['Kicking', 'CDLKICKING'], ['KickingByLength', 'CDLKICKINGBYLENGTH'],
  ['LadderBottom', 'CDLLADDERBOTTOM'], ['LongLeggedDoji', 'CDLLONGLEGGEDDOJI'], ['LongLineCandle', 'CDLLONGLINE'], ['Marubozu', 'CDLMARUBOZU'],
  ['MatchingLow', 'CDLMATCHINGLOW'], ['MatHold', 'CDLMATHOLD'], ['MorningDojiStar', 'CDLMORNINGDOJISTAR'], ['MorningStar', 'CDLMORNINGSTAR', (f) => !f.includes('eurusd')],
  ['OnNeck', 'CDLONNECK'], ['Piercing', 'CDLPIERCING'], ['RickshawMan', 'CDLRICKSHAWMAN', (f) => !f.includes('spy')], ['RiseFallThreeMethods', 'CDLRISEFALL3METHODS'],
  ['SeparatingLines', 'CDLSEPARATINGLINES'], ['ShootingStar', 'CDLSHOOTINGSTAR'], ['ShortLineCandle', 'CDLSHORTLINE', (f) => !f.includes('spy')], ['SpinningTop', 'CDLSPINNINGTOP', (f) => !f.includes('spy')],
  ['StalledPattern', 'CDLSTALLEDPATTERN'], ['StickSandwich', 'CDLSTICKSANDWICH', (f) => f.includes('ewz')], ['Takuri', 'CDLTAKURI'], ['TasukiGap', 'CDLTASUKIGAP'],
  ['Thrusting', 'CDLTHRUSTING'], ['Tristar', 'CDLTRISTAR'], ['UniqueThreeRiver', 'CDLUNIQUE3RIVER'], ['UpsideGapTwoCrows', 'CDLUPSIDEGAP2CROWS'],
  ['UpDownGapThreeMethods', 'CDLXSIDEGAP3METHODS'],
];
// the reference holds TA-Lib's ±100, the indicator ±1; Assert.AreEqual without a delta: exact
const exact = { scale: 100, tolerance: 1e-9 };

afterEach(() => { bridge.collect({ force: true }); });

describe('candlestick patterns against TA-Lib reference files, through the bridge', () => {
  for (const [name, column, where = () => true] of patterns) {
    describe(name, () => {
      for (const file of files.filter(where)) {
        test(`signals ${column} of ${file}`, () => {
          const { compared } = compareWithColumn(new L[name](), tradeBars(lx, file), column, exact);
          expect(compared).toBeGreaterThan(0);
        });
        test(`signals ${column} of ${file} again after reset`, () => {
          const pattern = new L[name]();
          const bars = tradeBars(lx, file);
          compareWithColumn(pattern, bars, column, exact);
          pattern.reset();
          compareWithColumn(pattern, bars, column, exact);
        });
      }
      test('reset returns it to the default state', () => {
        const pattern = new L[name]();
        for (const { bar } of tradeBars(lx, files[0])) pattern.update(bar);
        expect(pattern.isReady).toBe(true);
        pattern.reset();
        expectDefaultState(pattern, name);
      });
      test('ready exactly at its warm-up period', () => {
        const pattern = new L[name]();
        const period = pattern.warmUpPeriod;
        expect(period).toBeGreaterThan(0);
        const start = dateTime(2019, 1, 1);
        for (let i = 0; i < period; i++) {
          pattern.update(new L.TradeBar(addDays(start, i), equity('SPY'), 100 + i, 105 + i, 95 + i, 100 + i, 100, L.Time.oneDay));
          expect(pattern.isReady, `after ${i + 1} bars`).toBe(i === period - 1);
        }
        expect(pattern.samples).toBe(period);
      });
    });
  }
  test('the list is every pattern type of the manifest', () => {
    const manifestPatterns = concreteIndicatorTypes().filter((t) => t.ns.endsWith('CandlestickPatterns')).map((t) => t.name).sort();
    expect(manifestPatterns).toEqual(patterns.map(([n]) => n).sort());
  });
});
