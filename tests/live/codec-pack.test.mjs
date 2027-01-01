/**
 * The JavaScript side of the live data codec (lib/live/data-provider.mjs, lib/live/history.mjs): the flat Float64Array layouts
 * the engine's DataCodec decodes, a field at a time, and the shapes a history answer may take. The engine side is pinned by the
 * live suites; these pin the packers on their own, with the numbers worked out by hand (round 113).
 */
import { describe, test, expect } from 'vitest';
import { packTradeBars, packQuoteBars, packTicks, toMillis } from '../../lib/live/data-provider.mjs';
import { packHistory, historyKind, RESOLUTION_MS } from '../../lib/live/history.mjs';

const T = Date.UTC(2013, 9, 7, 13, 31);

describe('live data packers (round 113)', () => {
  test('toMillis takes a Date, a number of milliseconds or an ISO string, and refuses anything else by name', () => {
    expect(toMillis(new Date(T))).toBe(T);
    expect(toMillis(T)).toBe(T);
    expect(toMillis('2013-10-07T13:31:00Z')).toBe(T);
    expect(toMillis('2013-10-07T09:31:00-04:00')).toBe(T);
    expect(() => toMillis('yesterday')).toThrow(/invalid time "yesterday"/);
  });

  test('trade bars: seven numbers per bar, the period from the bar or the default, a missing volume is 0', () => {
    const packed = packTradeBars([{ time: T, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }, { time: new Date(T + 60_000), period: 3_600_000, open: 1.5, high: 1.5, low: 1.5, close: 1.5 }]);
    expect(packed).toBeInstanceOf(Float64Array);
    expect(Array.from(packed)).toEqual([T, 60_000, 1, 2, 0.5, 1.5, 10, T + 60_000, 3_600_000, 1.5, 1.5, 1.5, 1.5, 0]);
    expect(Array.from(packTradeBars([{ time: T, open: 1, high: 1, low: 1, close: 1 }], 1000)).slice(0, 2)).toEqual([T, 1000]);
    expect(packTradeBars([]).length).toBe(0);
  });

  test('quote bars: twelve numbers per bar, a missing side is all zeros, the sizes are the last ones', () => {
    const packed = packQuoteBars([{ time: T, bid: { open: 1, high: 2, low: 0.5, close: 1.5 }, lastBidSize: 7 }]);
    expect(Array.from(packed)).toEqual([T, 60_000, 1, 2, 0.5, 1.5, 7, 0, 0, 0, 0, 0]);
    const both = packQuoteBars([{ time: T, period: 1000, bid: { open: 1, high: 1, low: 1, close: 1 }, ask: { open: 2, high: 2, low: 2, close: 2 }, lastBidSize: 3, lastAskSize: 4 }]);
    expect(Array.from(both)).toEqual([T, 1000, 1, 1, 1, 1, 3, 2, 2, 2, 2, 4]);
  });

  test('ticks: eight numbers per tick, the type by name or number (trade 0, quote 1, open interest 2), the open interest travels in the price slot', () => {
    const packed = packTicks([
      { time: T, type: 'trade', price: 100, quantity: 5 },
      { time: T, type: 'quote', bidPrice: 99, bidSize: 1, askPrice: 101, askSize: 2 },
      { time: T, type: 'openInterest', openInterest: 1234 },
      { time: T, type: 1, price: 0 },
      { time: T },
    ]);
    expect(Array.from(packed)).toEqual([
      T, 0, 100, 5, 0, 0, 0, 0,
      T, 1, 0, 0, 99, 1, 101, 2,
      T, 2, 1234, 0, 0, 0, 0, 0,
      T, 1, 0, 0, 0, 0, 0, 0,
      T, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(packTicks([{ time: T, type: 'OpenInterest' }])[1]).toBe(0); // an unknown spelling falls back to a trade
    expect(packTicks([{ time: T, type: 'openinterest' }])[1]).toBe(2);
  });
});

describe('history answers (round 113)', () => {
  const request = (over = {}) => ({ resolution: 'Minute', tickType: 'Trade', dataType: 'TradeBar', periodMs: RESOLUTION_MS.Minute, ...over });

  test('the kind a request asks for: ticks at Tick resolution, quote bars for the Quote tick type or data type, trade bars otherwise', () => {
    expect(historyKind(request())).toBe('tradeBars');
    expect(historyKind(request({ resolution: 'Tick' }))).toBe('ticks');
    expect(historyKind(request({ tickType: 'Quote', dataType: 'QuoteBar' }))).toBe('quoteBars');
    expect(historyKind(request({ dataType: 'QuoteBar' }))).toBe('quoteBars');
    expect(historyKind(request({ resolution: 'Tick', tickType: 'Quote' }))).toBe('ticks');
  });

  test('a list of bars is packed by the request (the request period fills the bars), a list of ticks at Tick resolution, a typed array or numbers pass through', () => {
    const bars = [{ time: T, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }];
    expect(packHistory(request(), bars)).toEqual({ kind: 'tradeBars', values: [T, 60_000, 1, 2, 0.5, 1.5, 3], exchangeTime: false });
    expect(packHistory(request({ resolution: 'Hour', periodMs: RESOLUTION_MS.Hour }), bars).values[1]).toBe(3_600_000);
    const ticks = [{ time: T, price: 9, quantity: 1 }];
    expect(packHistory(request({ resolution: 'Tick' }), ticks)).toEqual({ kind: 'ticks', values: [T, 0, 9, 1, 0, 0, 0, 0], exchangeTime: false });
    const quotes = [{ time: T, bid: { open: 1, high: 1, low: 1, close: 1 }, ask: { open: 2, high: 2, low: 2, close: 2 } }];
    expect(packHistory(request({ tickType: 'Quote', dataType: 'QuoteBar' }), quotes).kind).toBe('quoteBars');
    const raw = new Float64Array([T, 60_000, 1, 2, 0.5, 1.5, 3]);
    expect(packHistory(request(), raw)).toEqual({ kind: null, values: Array.from(raw), exchangeTime: false });
    expect(packHistory(request(), [T, 60_000, 1, 2, 0.5, 1.5, 3])).toEqual({ kind: null, values: Array.from(raw), exchangeTime: false });
  });

  test('an object answer: bars/ticks/values under their keys, the kind and exchangeTime flags honoured; null is no data; an empty list is an empty answer', () => {
    const bars = [{ time: T, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }];
    expect(packHistory(request(), { bars, exchangeTime: true })).toEqual({ kind: 'tradeBars', values: [T, 60_000, 1, 2, 0.5, 1.5, 3], exchangeTime: true });
    expect(packHistory(request(), { ticks: [{ time: T, price: 9 }], kind: 'ticks' }).kind).toBe('ticks');
    expect(packHistory(request(), { kind: 'quoteBars', bars: [{ time: T, bid: { open: 1, high: 1, low: 1, close: 1 } }] }).values.length).toBe(12);
    expect(packHistory(request(), { values: [1, 2, 3], kind: 'tradeBars' })).toEqual({ kind: 'tradeBars', values: [1, 2, 3], exchangeTime: false });
    expect(packHistory(request(), null)).toBeNull();
    expect(packHistory(request(), undefined)).toBeNull();
    expect(packHistory(request(), [])).toEqual({ kind: null, values: [], exchangeTime: false });
    expect(packHistory(request(), { bars: [], exchangeTime: true })).toEqual({ kind: null, values: [], exchangeTime: true });
  });
});
