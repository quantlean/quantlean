import { describe, expect, test } from 'vitest';
import path from 'node:path';
import { readZipEntries, readLeanCsv } from '../../lib/live/zip.mjs';
import { dataFolder } from '../regression/helpers.mjs';

describe('LEAN zip reader', () => {
  test('a ZIP64 data file (the crypto futures sample: 0xffff entries in the end record, the real count in the zip64 record)', () => {
    const entries = readZipEntries(path.join(dataFolder, 'cryptofuture', 'binance', 'minute', 'btcusd', '20221213_quote.zip'));
    expect(Object.keys(entries)).toEqual(['20221213_btcusd_minute_quote_perp.csv']);
    expect(entries['20221213_btcusd_minute_quote_perp.csv'].length).toBe(88925);
    expect(Buffer.from(entries['20221213_btcusd_minute_quote_perp.csv']).toString('utf8').split('\n')[0]).toBe('0,17203.9,17207.5,17203.9,17207.5,1565,17204,17207.6,17204,17207.6,221');
  });

  test('a plain data file and a multi-entry option file', () => {
    expect(readLeanCsv(path.join(dataFolder, 'equity', 'usa', 'minute', 'spy', '20131007_trade.zip')).length).toBe(828);
    const option = readZipEntries(path.join(dataFolder, 'option', 'usa', 'minute', 'goog', '20151224_quote_american.zip'));
    expect(Object.keys(option).length).toBe(2192);
    expect(option['20151224_goog_minute_quote_american_call_7525000_20151224.csv']).toBeDefined();
    expect(readLeanCsv(path.join(dataFolder, 'equity', 'usa', 'minute', 'spy', '19990101_trade.zip'))).toEqual([]); // a missing file reads as no lines
  });
});
