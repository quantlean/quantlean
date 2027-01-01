/**
 * The pieces of `quantlean data download` that the end to end tests exercise only as a whole (lib/data/download.mjs): the
 * chunks a range is asked in, the manifest key of a chunk, and the retries with their exponential delay (round 113).
 */
import { describe, test, expect } from 'vitest';
import { chunks, chunkKey, withRetries } from '../../lib/data/download.mjs';

const DAY = 86_400_000;
const d = (iso) => Date.UTC(...iso.split('-').map(Number).map((n, i) => (i === 1 ? n - 1 : n)));

describe('data download: chunks, keys and retries (round 113)', () => {
  test('Hour and Daily data are asked in one chunk over the whole range (the end day included); finer resolutions by calendar month, cut at the range', () => {
    expect(chunks('20130102', '20130131', 'Daily')).toEqual([[d('2013-01-02'), d('2013-01-31') + DAY]]);
    expect(chunks('20130102', '20141231', 'Hour')).toEqual([[d('2013-01-02'), d('2015-01-01')]]);
    expect(chunks('20130115', '20130310', 'Minute')).toEqual([
      [d('2013-01-15'), d('2013-02-01')],
      [d('2013-02-01'), d('2013-03-01')],
      [d('2013-03-01'), d('2013-03-11')],
    ]);
    expect(chunks('20131201', '20140105', 'Second')).toEqual([[d('2013-12-01'), d('2014-01-01')], [d('2014-01-01'), d('2014-01-06')]]);
    // one day is one chunk, whatever the resolution
    expect(chunks('20130107', '20130107', 'Tick')).toEqual([[d('2013-01-07'), d('2013-01-08')]]);
    expect(chunks('20130107', '20130107', 'Daily')).toEqual([[d('2013-01-07'), d('2013-01-08')]]);
  });

  test('the manifest key names the provider file, the symbol, the data type, the resolution and the first and last day of the chunk', () => {
    const symbol = { value: 'BTCUSD', market: 'coinbase', securityType: 'Crypto' };
    const [[chunkStart, chunkEnd]] = chunks('20210101', '20210131', 'Minute');
    expect(chunkKey({ file: '/somewhere/modules/binance.data.ts', symbol, dataType: 'Trade', resolution: 'Minute', chunkStart, chunkEnd })).toBe('binance.data.ts|Crypto|coinbase|BTCUSD|Trade|Minute|2021-01-01|2021-01-31');
    // the same chunk of another data type, resolution or provider is another key
    expect(chunkKey({ file: 'x.data.ts', symbol, dataType: 'Quote', resolution: 'Minute', chunkStart, chunkEnd })).not.toBe(chunkKey({ file: 'x.data.ts', symbol, dataType: 'Trade', resolution: 'Minute', chunkStart, chunkEnd }));
    expect(chunkKey({ file: 'x.data.ts', symbol, dataType: 'Trade', resolution: 'Hour', chunkStart, chunkEnd })).not.toBe(chunkKey({ file: 'x.data.ts', symbol, dataType: 'Trade', resolution: 'Minute', chunkStart, chunkEnd }));
  });

  test('withRetries: a failing call is retried the given number of times with a doubling delay, each retry logged; past the retries the last error is thrown; a success returns at once', async () => {
    const sleeps = [];
    const logs = [];
    const sleep = async (ms) => { sleeps.push(ms); };
    const log = (level, m) => logs.push(`${level}: ${m}`);
    let calls = 0;
    const flaky = async () => { calls++; if (calls < 3) throw new Error(`HTTP 429 (${calls})`); return 'ok'; };
    await expect(withRetries(flaky, { retries: 3, delayMs: 100, log, label: 'IBM Trade Minute', sleep })).resolves.toBe('ok');
    expect(calls).toBe(3);
    expect(sleeps).toEqual([100, 200]);
    expect(logs).toEqual([
      'Trace: data download: IBM Trade Minute failed (HTTP 429 (1)); retry 1 of 3 in 100 ms',
      'Trace: data download: IBM Trade Minute failed (HTTP 429 (2)); retry 2 of 3 in 200 ms',
    ]);
    // exhausted: four calls for three retries, delays 100, 200, 400, the fourth error is the one thrown
    sleeps.length = 0; calls = 0;
    await expect(withRetries(async () => { calls++; throw new Error(`down ${calls}`); }, { retries: 3, delayMs: 100, sleep })).rejects.toThrow('down 4');
    expect(calls).toBe(4);
    expect(sleeps).toEqual([100, 200, 400]);
    // no retries: one call, the error as it is, nothing slept
    sleeps.length = 0; calls = 0;
    await expect(withRetries(async () => { calls++; throw new Error('once'); }, { retries: 0, sleep })).rejects.toThrow('once');
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
    // a success needs no retry and no sleep
    calls = 0;
    await expect(withRetries(async () => { calls++; return 42; }, { retries: 3, sleep })).resolves.toBe(42);
    expect(calls).toBe(1);
    expect(sleeps).toEqual([]);
    // an error that is not an Error is logged as its text
    logs.length = 0;
    await expect(withRetries(async () => { throw 'plain text'; }, { retries: 1, delayMs: 5, log, sleep })).rejects.toBe('plain text');
    expect(logs[0]).toContain('failed (plain text); retry 1 of 1 in 5 ms');
  });
});
