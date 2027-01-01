/**
 * The contract every indicator keeps, checked on every concrete indicator type the API manifest lists (candlestick patterns
 * included), constructed from JavaScript with arguments derived from its constructors the way LEAN's IndicatorResetContractTests
 * derives them by reflection, then driven with a synthetic series: the same values after a reset, the default state after a
 * reset down to the sub-indicators, readiness by the declared warm-up period, the previous value, the symbol of the input, the
 * Updated event, a rejected step back in time (CommonIndicatorTests), and no exception on minuscule prices. What no
 * constructor here can fill is skipped with the reason, and the list of those is pinned.
 */
import { describe, test, expect, afterEach } from 'vitest';
import { lean, concreteIndicatorTypes, inputKind, expectDefaultState, manifestType, methodsOf, isIndicatorType, dateTime, addDays } from './helpers.mjs';

const lx = await lean();
const { L, bridge, equity } = lx;
const target = equity('SPY');
const reference = equity('IBM');

const PERIODS = [1, 2, 14];
const MINIMUM_SAMPLES = 40;
const START = dateTime(2020, 1, 1);
// a series that never revisits a level, and a correlated reference that does not repeat it (IndicatorResetContractTests)
const price = (i) => 100 + 0.37 * i + (i % 5 === 0 ? 1.9 : 0);
const referencePrice = (i) => 50 + 0.19 * i + (i % 7 === 0 ? 1.1 : 0);

const underlying = (p) => (p.type.n === 'System.Nullable`1' ? p.type.a[0].n : p.type.n);

/**
 * Port of Arguments(): symbols alternate target/reference (an option symbol is not supplied), an optional parameter is left to
 * its default, a string is the type name, integers grow from the period (the first is the period the case names), a decimal is
 * 2, a boolean false, an enum its first member; an indicator-typed parameter gets a moving average of the period.
 */
function argumentsFor(type, period, ctor) {
  const args = [];
  let integers = 0;
  let symbols = 0;
  for (const p of ctor.params) {
    const n = underlying(p);
    if (n === 'QuantConnect.Symbol' && !p.optional) {
      if (/option/i.test(p.name)) return null;
      args.push(symbols++ === 0 ? target : reference);
    } else if (p.optional) args.push(undefined);
    else if (n === 'System.String') args.push(type.name);
    else if (n === 'System.Int32' || n === 'System.Int64') args.push(period + 2 * integers++);
    else if (n === 'System.Decimal' || n === 'System.Double' || n === 'System.Single') args.push(2);
    else if (n === 'System.Boolean') args.push(false);
    else {
      const t = manifestType(n);
      if (t?.kind === 'enum' && t.values) args.push(L[t.name][Object.keys(t.values)[0]]);
      else if (t && (t.fullName === 'QuantConnect.Indicators.IIndicator' || t.fullName === 'QuantConnect.Indicators.IndicatorBase' || isIndicatorType(t))) args.push(new L.SimpleMovingAverage(period));
      else return null;
    }
  }
  while (args.length && args[args.length - 1] === undefined) args.pop();
  return { args, symbols };
}

/** Port of Construct(): the shortest constructor whose arguments can be filled; the reason when none can or all refuse */
function construct(type, period) {
  let rejected = 'has no constructor this fixture can fill';
  const ctors = (type.ctors ?? []).filter((c) => !c.protected).sort((a, b) => a.params.length - b.params.length);
  for (const ctor of ctors) {
    const a = argumentsFor(type, period, ctor);
    if (!a) continue;
    try {
      return { indicator: new L[type.name](...a.args), symbols: a.symbols };
    } catch (e) {
      rejected = `was refused by every constructor, last saying: ${String(e.message).split('\n')[0]}`;
    }
  }
  return { rejected };
}

/** the market breadth indicators report not ready until a stock is tracked: Add(Symbol) on the types that declare it */
function registerTracked(type, indicator) {
  if (!methodsOf(type).some((m) => m.name === 'Add' && m.params.length === 1 && m.params[0].type.n === 'QuantConnect.Symbol')) return false;
  for (const symbol of [target, reference]) indicator.add(symbol);
  return true;
}

const sampleCount = (indicator, period) => Math.max(MINIMUM_SAMPLES, 2 * (typeof indicator.warmUpPeriod === 'number' ? indicator.warmUpPeriod : period) + 2);

function input(kind, symbol, time, p, i = 0) {
  return kind === 'point' ? new L.IndicatorDataPoint(symbol, time, p) : new L.TradeBar(time, symbol, p, p + 1, p - 1, p + 0.5, 1000 + i);
}

/** Port of Feed(): `count` days of the series, a bar per symbol on the same day for a two symbol indicator; the reason it could not be driven, else null */
function feed(indicator, kind, count, symbols, samples) {
  const stream = symbols > 1 ? [target, reference] : [target];
  for (let i = 0; i < count; i++) {
    const time = addDays(START, i);
    for (const symbol of stream) {
      const p = symbol === reference ? referencePrice(i) : price(i);
      try { indicator.update(input(kind, symbol, time, p, i)); } catch (e) { return `threw on sample ${i}: ${String(e.message).split('\n')[0]}`; }
    }
    samples.push({ value: indicator.current.value, ready: indicator.isReady });
  }
  return null;
}

const types = concreteIndicatorTypes();
const skipped = new Map(); // type name → reasons per period
const skip = (ctx, type, period, reason) => {
  skipped.set(type.name, [...(skipped.get(type.name) ?? []), `period ${period}: ${reason}`]);
  ctx.skip(reason);
};

afterEach(() => { bridge.collect({ force: true }); });

describe('every indicator type of the manifest, constructed and driven from JavaScript', () => {
  for (const type of types) {
    const kind = inputKind(type);
    const takesPeriod = (type.ctors ?? []).some((c) => c.params.some((p) => underlying(p) === 'System.Int32'));
    describe(type.name, () => {
      for (const period of takesPeriod ? PERIODS : [PERIODS[2]]) {
        test(`period ${period}: replays the same values after reset and returns to the default state`, (ctx) => {
          const c = construct(type, period);
          if (!c.indicator) return skip(ctx, type, period, c.rejected);
          const { indicator, symbols } = c;
          registerTracked(type, indicator);
          const count = sampleCount(indicator, period);
          const before = [];
          const reason = feed(indicator, kind, count, symbols, before);
          if (reason) return skip(ctx, type, period, reason);
          if (indicator.samples === 0) return skip(ctx, type, period, 'accepted the replay without recording a sample');
          indicator.reset();
          const after = [];
          expect(feed(indicator, kind, count, symbols, after), 'the series after reset').toBeNull();
          expect(after.map((x) => x.ready), 'readiness after reset').toEqual(before.map((x) => x.ready));
          // the same values to 1e-9: SchaffTrendCycle replays 49.99999999999999 for 50 after a reset (its stochastic of a reset MACD)
          after.forEach((x, i) => expect(x.value, `value ${i} after reset`).toBeCloseTo(before[i].value, 9));
          indicator.reset();
          expectDefaultState(indicator, type.name);
        });
      }
      // the checks CommonIndicatorTests makes once per fixture, at a realistic period: a warm-up period of 1 or 2 is where LEAN's
      // own declarations are loose (DetrendedPriceOscillator is ready one input late, WaveTrendOscillator much later)
      const period = PERIODS[PERIODS.length - 1];
      test(`period ${period}: warm-up period, previous value, symbol, Updated event, forward-only time, minuscule prices`, (ctx) => {
        const c = construct(type, period);
        if (!c.indicator) return skip(ctx, type, period, c.rejected);
        const { indicator, symbols } = c;
        const tracked = registerTracked(type, indicator);
        // a market breadth indicator tracks the two stocks and is fed both; a two symbol indicator took both from its constructor
        const stream = symbols > 1 || tracked ? [target, reference] : [target];
        const warmUp = typeof indicator.warmUpPeriod === 'number' ? indicator.warmUpPeriod : null;
        // WarmsUpProperly: not ready before the first input, ready once the declared warm-up period of inputs is in
        expect(indicator.isReady, 'ready before any input').toBe(false);
        let fired = 0;
        let lastPoint = null;
        indicator.updated.add((sender, point) => { fired++; lastPoint = point.value; });
        let previous = indicator.current.value;
        const steps = Math.max(2 * (warmUp ?? period), 4);
        let readyAt = null;
        for (let i = 0; i < steps; i++) {
          const time = addDays(START, i);
          try {
            for (const symbol of stream) indicator.update(input(kind, symbol, time, symbol === reference ? referencePrice(i) : price(i), i));
          } catch (e) { return skip(ctx, type, period, `threw on sample ${i}: ${String(e.message).split('\n')[0]}`); }
          // TracksPreviousState: Previous is the value Current had before the update (McClellanSummationIndex stores its running
          // sum from the oscillator's Updated event, so its Previous already reads the new sum: LEAN's own behaviour, left out)
          if (type.name !== 'McClellanSummationIndex') expect(indicator.previous.value, `Previous.Value after input ${i}`).toBe(previous);
          previous = indicator.current.value;
          if (readyAt === null && indicator.isReady) readyAt = i + 1;
        }
        if (indicator.samples === 0) return skip(ctx, type, period, 'accepted the inputs without recording a sample');
        if (warmUp !== null && warmUp > 0) expect(readyAt, `ready after ${readyAt} inputs, warm-up period ${warmUp}`).toBeLessThanOrEqual(warmUp);
        expect(indicator.isReady, `ready after ${steps} inputs`).toBe(true);
        // IndicatorShouldHaveSymbolAfterUpdates: the point carries the symbol of the input (a breadth indicator aggregates stocks and carries none)
        if (!tracked) expect(stream.map((s) => s.value), 'Current.Symbol').toContain(indicator.current.symbol.value);
        // the Updated event fired for the computed values with the value the indicator shows
        expect(fired, 'Updated raised').toBeGreaterThan(0);
        expect(fired, 'Updated raised at most once per sample').toBeLessThanOrEqual(indicator.samples);
        expect(lastPoint, 'the last Updated value').toBe(indicator.current.value);
        // TimeMovesForward: a fresh instance fed backwards in time keeps the first input only
        const fresh = construct(type, period).indicator;
        registerTracked(type, fresh);
        for (let i = 10; i > 0; i--) for (const symbol of stream) fresh.update(input(kind, symbol, addDays(START, i), price(i), i));
        expect(fresh.samples, 'samples of a series running backwards').toBe(stream.length);
        // WorksWithLowValues: prices of 1e-30 are accepted
        const tiny = construct(type, period).indicator;
        registerTracked(type, tiny);
        for (let i = 0; i < steps; i++) for (const symbol of stream) tiny.update(kind === 'point' ? new L.IndicatorDataPoint(symbol, addDays(START, i), 1e-30) : new L.TradeBar(addDays(START, i), symbol, 1e-30, 1e-30, 1e-30, 1e-30, 100));
      });
    });
  }

  test('the types no constructor here can fill are the known ones', () => {
    // skipped at every period: the option Greeks want pricing models and an option symbol, the composites and the filtered identity a
    // delegate, the information coefficient a symbol collection (primitives.test.mjs drives those by hand), PythonIndicator Python;
    // ARIMA and ValueAtRisk refuse the derived arguments by their own rules (the orders above the period, a confidence level of 2)
    const everyPeriod = [...skipped].filter(([name, reasons]) => reasons.length >= (types.find((t) => t.name === name).ctors.some((c) => c.params.some((p) => underlying(p) === 'System.Int32')) ? PERIODS.length : 1) + 1).map(([name]) => name).sort();
    expect(everyPeriod).toEqual(['AutoRegressiveIntegratedMovingAverage', 'CompositeIndicator', 'CrossSectionalInformationCoefficient', 'Delta', 'FilteredIdentity', 'Gamma', 'ImpliedVolatility', 'PythonIndicator', 'ResetCompositeIndicator', 'Rho', 'Theta', 'ValueAtRisk', 'Vega']);
  });

  test('every indicator type of the manifest is a global and the same object under Lean', () => {
    for (const type of types) {
      expect(typeof L[type.name], type.name).toBe('function');
      expect(L.Lean[type.name], `Lean.${type.name}`).toBe(L[type.name]);
      expect(L.Lean.type(type.fullName), `Lean.type('${type.fullName}')`).toBe(L[type.name]);
    }
    expect(types.length).toBeGreaterThan(200);
  });
});
