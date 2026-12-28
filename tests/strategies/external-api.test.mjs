// External APIs from a strategy, against a counting API server: which paths LEAN caches (a RemoteFile source, per URL, in
// the cache folder, across backtests), which it does not (Rest sources, download()), and the CachedHttp module over the
// object store (one request per URL per time-to-live, nothing on a second backtest over the same dates).
import path from 'node:path';
import fs from 'node:fs';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { runStrategy, ok } from './helpers/run-strategy.mjs';
import { runsRoot } from '../regression/helpers.mjs';
import { startApiServer } from './helpers/api-server.mjs';
import { closeSyncHttp } from '../../lib/engine/sync-http.mjs';

let server;
const shared = path.join(runsRoot, 'external-api');
beforeAll(async () => {
  server = await startApiServer();
  process.env.QC_TEST_API_BASE = server.base;
  fs.rmSync(shared, { recursive: true, force: true });
  fs.mkdirSync(shared, { recursive: true });
});
afterAll(async () => { server?.close(); await closeSyncHttp(); });

const dirs = { 'object-store-root': path.join(shared, 'store'), 'cache-location': path.join(shared, 'cache') };

describe('external APIs from a strategy', () => {
  test('first backtest: the remote file is fetched once, the dated remote files and the rest source once a day, download() every day, the cache once per URL', async () => {
    await server.reset();
    const r = await runStrategy('ExternalApiWorkbench', {}, dirs);
    ok(r);
    const stats = await server.stats();
    // five trading days (October 7 to 11); LEAN asked the whole remote file once and reads every day from its copy
    expect(r.find(/^latest values=/)).toBe('latest values=1,1,1,1,1');
    expect(stats.paths['/latest.csv']).toBe(1);
    // the dated remote file: one URL per day, each fetched once
    expect(r.find(/^daily values=/)).toBe('daily values=1,1,1,1,1');
    expect(Object.keys(stats.paths).filter((p) => p.startsWith('/daily.csv?date=')).length).toBe(5);
    // the rest source: one request per day, never cached (the value is the request count of the URL)
    expect(r.find(/^rest values=/)).toBe('rest values=1,1,1,1,1');
    expect(Object.keys(stats.paths).filter((p) => p.startsWith('/rest/SPY?date=')).length).toBe(5);
    // download() asks every time: the served count of /quote/SPY/<day> grows with the cache's own request of the same URL
    expect(r.find(/^raw served=/)).toBe('raw served=1,1,1,1,1');
    expect(r.find(/^quotes /)).toBe('quotes 2013-10-07:110/2:110/1 2013-10-08:111/2:111/1 2013-10-09:112/2:112/1 2013-10-10:113/2:113/1 2013-10-11:114/2:114/1');
    // the cache: two URLs a day asked three times each, one request per URL; the row the API lacks is asked again each day and never stored
    expect(r.find(/^cache /)).toBe('cache requests=15 hits=20 empty=5 expired=0 keys=10');
    expect(stats.paths['/quote/SPY/2013-10-14']).toBe(5);
    expect(r.find(/^secure /)).toBe('secure ok=true apiKey=demo unauthorized=true failed=true');
    expect(r.log.filter((l) => /download failed .*HTTP (401|500|404)/.test(l)).length).toBe(7); // 5 missing rows, the unauthorized call, the failing call, each logged by the download provider
    // LEAN's copies of the remote files, named by the MD5 of the URL, under the configured cache location (a LEAN patch; upstream writes ./cache/data of the working directory)
    expect(fs.readdirSync(path.join(dirs['cache-location'], 'remote-files')).filter((f) => f.endsWith('.csv')).length).toBe(6);
  }, 300_000);

  test('second backtest over the same dates: the remote files come from the cache folder, the cached URLs from the object store; rest and download() ask again', async () => {
    await server.reset();
    const r = await runStrategy('ExternalApiWorkbench', {}, dirs);
    ok(r);
    const stats = await server.stats();
    expect(stats.paths['/latest.csv']).toBeUndefined();
    expect(Object.keys(stats.paths).filter((p) => p.startsWith('/daily.csv')).length).toBe(0);
    expect(Object.keys(stats.paths).filter((p) => p.startsWith('/rest/SPY')).length).toBe(5);
    expect(r.find(/^cache /)).toBe('cache requests=5 hits=30 empty=5 expired=0 keys=10'); // only the row the API still lacks
    expect(r.find(/^quotes /)).toBe('quotes 2013-10-07:110/2:110/1 2013-10-08:111/2:111/1 2013-10-09:112/2:112/1 2013-10-10:113/2:113/1 2013-10-11:114/2:114/1'); // the stored answers
    expect(r.find(/^raw served=/)).toBe('raw served=1,1,1,1,1'); // download() asked again (the counts restarted with the server's reset)
    expect(r.find(/^latest values=/)).toBe('latest values=1,1,1,1,1'); // the copy from the first backtest
  }, 300_000);

  test('the edges of download(): a redirect is followed, gzip is decoded, unicode survives, 204 and failures are empty strings with a log line', async () => {
    const r = await runStrategy('HttpEdgesWorkbench');
    ok(r);
    expect(r.find(/^redirect: /)).toMatch(/^redirect: ok len=59 .*price.*110/);
    expect(r.find(/^gzip: /)).toMatch(/^gzip: ok len=\d+ .*gzip.*true/);
    expect(r.find(/^unicode: /)).toBe('unicode: ok len=25 "name,note\\nSPY,caf\u00e9 \u65e5\u672c \ud83d\ude80\\n"');
    expect(r.find(/^empty204: /)).toBe('empty204: ok len=0 ""');
    expect(r.find(/^binary: /)).toMatch(/^binary: ok len=6 /); // a string, as download() is: bytes that are not UTF-8 become replacement characters
    expect(r.find(/^space: /)).toMatch(/^space: ok len=59 /);
    expect(r.find(/^encoded: /)).toMatch(/^encoded: ok len=59 /);
    expect(r.find(/^unicodeHeader: /)).toMatch(/^unicodeHeader: ok len=36 .*ok.*true/);
    expect(r.find(/^closedPort: /)).toBe('closedPort: ok len=0 ""');
    expect(r.find(/^badUrl: /)).toBe('badUrl: ok len=0 ""');
    expect(r.log.filter((l) => /download failed for (http:\/\/127\.0\.0\.1:9\/nothing|not a url)/.test(l)).length).toBe(2);
  }, 300_000);

  test('http-timeout-ms bounds a synchronous request: a slow answer is an empty string after the timeout, the backtest goes on', async () => {
    const started = Date.now();
    const r = await runStrategy('HttpEdgesWorkbench', { slow: 'yes' }, { 'http-timeout-ms': 500 });
    ok(r);
    expect(r.find(/^slow: /)).toBe('slow: ok len=0 ""');
    expect(r.log.filter((l) => /download failed for .*\/slow: .*timed out after 500 ms/.test(l)).length).toBe(1);
    expect(r.find(/^redirect: /)).toMatch(/^redirect: ok len=59 /); // the other requests were not affected
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 300_000);

  test('a time-to-live of zero asks the API on every read; a fresh cache folder fetches the remote files again', async () => {
    await server.reset();
    const fresh = { 'object-store-root': path.join(shared, 'store-ttl0'), 'cache-location': path.join(shared, 'cache-fresh') };
    const r = await runStrategy('ExternalApiWorkbench', { ttlHours: '0' }, fresh);
    ok(r);
    const stats = await server.stats();
    expect(r.find(/^cache /)).toBe('cache requests=35 hits=0 empty=5 expired=20 keys=10'); // 3 reads x 2 URLs x 5 days, every read a request, the second and third of a day finding a stale entry
    expect(stats.paths['/latest.csv']).toBe(1);
    expect(fs.readdirSync(path.join(fresh['cache-location'], 'remote-files')).filter((f) => f.endsWith('.csv')).length).toBe(6);
  }, 300_000);
});
