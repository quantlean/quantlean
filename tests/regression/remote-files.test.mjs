import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { seedRemoteFiles } from './helpers.mjs';

describe('remote custom data snapshots', () => {
  test('the harness seeds the cache under the names LEAN derives from the URLs, and keeps what is already there', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-remote-files-'));
    try {
      expect(seedRemoteFiles(dir)).toBe(6);
      // the MD5 of the URL (UTF-8, lowercase hex) plus the extension of the URL path: the names RemoteFileSubscriptionStreamReader writes
      expect(fs.readdirSync(path.join(dir, 'remote-files')).sort()).toEqual([
        '0cd109f96071474b1e889fc1af45c98a.csv', // BITFINEX BTCUSD through the QuantConnect proxy, first key
        '193cdff1d7335f1683c66fad79a759a1.csv', // dropbox path_to_my_csv_data.csv
        '2254223c687386415b9538346c33df33.csv', // BITFINEX BTCUSD, second key (same content)
        '35c789522f602107c329516c57620aa3.csv', // dropbox CAPE.csv
        '40bfc67be72a48743afa66070e4805aa.csv', // dropbox daily-stock-picker-backtest.csv
        'f6894117612d4440799a28fe73ab66c0.csv', // BITSTAMPUSD through the QuantConnect proxy
      ]);
      const bitfinex = fs.readFileSync(path.join(dir, 'remote-files', '0cd109f96071474b1e889fc1af45c98a.csv'), 'utf8');
      expect(bitfinex.split('\n')[0]).toBe('code,date,high,low,mid,last,bid,ask,volume');
      expect(bitfinex).toMatch(/\nBTCUSD,2020-01-06,/); // the consolidate and custom data regression algorithms run in January 2020
      fs.writeFileSync(path.join(dir, 'remote-files', 'f6894117612d4440799a28fe73ab66c0.csv'), 'kept');
      expect(seedRemoteFiles(dir)).toBe(0);
      expect(fs.readFileSync(path.join(dir, 'remote-files', 'f6894117612d4440799a28fe73ab66c0.csv'), 'utf8')).toBe('kept');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
