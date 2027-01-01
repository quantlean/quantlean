/**
 * Every LEAN indicator with a reference data file (Tests/TestData) constructed, fed and read from JavaScript through the bridge,
 * against the columns and tolerances of LEAN's own NUnit tests (reference-catalog.mjs): the value, the same values after a
 * reset, and the default state after a reset down to the sub-indicators. The runtime is booted in this process without the
 * engine (helpers.mjs), as `quantlean research` boots it.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, tradeBars, points, compareWithColumn, inputKind, indicatorType, concreteIndicatorTypes, expectDefaultState } from './helpers.mjs';
import { catalog, notInCatalog } from './reference-catalog.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;

const resolveArg = (a) => (a && typeof a === 'object' ? (a.$symbol ? equity(a.$symbol) : L[a.$enum][a.name]) : a);
const describeArg = (a) => (a && typeof a === 'object' ? a.$symbol ?? `${a.$enum}.${a.name}` : JSON.stringify(a));
const label = (c) => `${c.type}(${c.args.map(describeArg).join(', ')})`;

/** the indicator of a case: `new Type(...args)`, with the tracked stocks added for the market breadth indicators */
function construct(c) {
  const indicator = new L[c.type](...c.args.map(resolveArg));
  for (const ticker of c.track ?? []) indicator.add(equity(ticker));
  return indicator;
}

/** the rows of the case's file as the indicator takes them: (time, close) for a point indicator, a TradeBar otherwise */
const feedOf = (c) => (inputKind(indicatorType(c.type)) === 'point' ? points(lx, c.file) : tradeBars(lx, c.file));

// the proxies of a test (bars, points read) are released once the test's job is over
afterEach(() => { bridge.collect({ force: true }); });

describe("indicators against LEAN's reference data, through the bridge", () => {
  for (const c of catalog) {
    describe(`${label(c)} on ${c.file}`, () => {
      for (const column of c.columns) {
        test(`column "${column.column}"${column.select ? ` is ${column.select}` : ''}`, () => {
          const { compared } = compareWithColumn(construct(c), feedOf(c), column.column, column);
          expect(compared, 'rows compared').toBeGreaterThan(0);
        });
      }
      test('the same values after reset (ComparesAgainstExternalDataAfterReset)', () => {
        const indicator = construct(c);
        const feed = feedOf(c);
        const [column] = c.columns;
        const first = compareWithColumn(indicator, feed, column.column, column);
        indicator.reset();
        const second = compareWithColumn(indicator, feed, column.column, column);
        expect(second.compared).toBe(first.compared);
      });
      test('reset returns it and its sub-indicators to the default state (ResetsProperly)', () => {
        const indicator = construct(c);
        for (const { time, close, bar } of feedOf(c)) { if (bar) indicator.update(bar); else indicator.update(time, close); }
        expect(indicator.isReady).toBe(true);
        indicator.reset();
        expectDefaultState(indicator, c.type);
      });
    });
  }
});

describe('coverage of the catalog', () => {
  test('every reference case names a type of the manifest with the arguments of its shortest matching constructor', () => {
    for (const c of catalog) {
      const type = indicatorType(c.type);
      expect(type, c.type).toBeDefined();
      expect(typeof L[c.type], `${c.type} is a global`).toBe('function');
      const fits = (type.ctors ?? []).some((ctor) => ctor.params.filter((p) => !p.optional).length <= c.args.length && c.args.length <= ctor.params.length);
      expect(fits, `${label(c)} matches a constructor: ${type.ctors.map((k) => `(${k.params.map((p) => p.name).join(', ')})`).join(' ')}`).toBe(true);
    }
  });
  test('every concrete indicator type of the manifest is in the catalog, or has no reference file in LEAN, or is accounted for', () => {
    const inCatalog = new Set(catalog.map((c) => c.type));
    // LEAN tests these with inline numbers or not at all (the contract sweep constructs and drives them; primitives.test.mjs has the inline cases)
    const inlineOnly = ['CompositeIndicator', 'CrossSectionalInformationCoefficient', 'Delay', 'FilteredIdentity', 'Identity', 'IntradayVwap', 'MeanAbsoluteDeviation', 'Momentum', 'Momersion', 'MomersionIndicator', 'PythonIndicator', 'ResetCompositeIndicator', 'Sum', 'TimeSeriesInformationCoefficient', 'WilderMovingAverage'];
    const unaccounted = concreteIndicatorTypes()
      .filter((t) => !t.ns.endsWith('CandlestickPatterns'))
      .map((t) => t.name)
      .filter((n) => !inCatalog.has(n) && !(n in notInCatalog) && !inlineOnly.includes(n));
    expect(unaccounted).toEqual([]);
  });
});
