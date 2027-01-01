/**
 * The request cache of `quantlean data download` (lib/data/download.mjs) with the engine faked: what a run records and what it
 * leaves alone. The end to end cache test (a real provider, the wasm writer) is in data.test.mjs.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { runDownloadJob, readManifest, writeManifest, MANIFEST_NAME } from '../../lib/data/download.mjs';

let dir;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-download-cache-'));
  fs.mkdirSync(path.join(dir, 'data'));
  // a provider answering one daily bar per request
  fs.writeFileSync(path.join(dir, 'one.data.mjs'), `
export default class One {
  calls = 0;
  start() {}
  async getHistory(request) { this.calls++; return [{ time: request.start, open: 1, high: 1, low: 1, close: 1, volume: 1 }]; }
}
`);
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** the engine's two exports as the job sees them */
const fakeExports = () => ({
  SymbolInfo: (json) => { const { value, market, securityType } = JSON.parse(json); return JSON.stringify({ value, id: `${value} R735QTJ8XC9X`, market, securityType, dataTimeZone: 'America/New_York', exchangeTimeZone: 'America/New_York' }); },
  WriteData: (json, values) => JSON.stringify({ count: values.length / 7, first: '', last: '', path: `${JSON.parse(json).symbol.value}.zip` }),
});

const run = (ticker, overwrite) => runDownloadJob({
  exports: fakeExports(),
  config: { 'data-folder': path.join(dir, 'data') },
  log: () => {},
  download: { file: path.join(dir, 'one.data.mjs'), tickers: [ticker], securityType: 'Equity', market: 'usa', resolution: 'Daily', dataTypes: ['Trade'], start: '20130102', end: '20130131', overwrite, workspaceDir: dir, projectDir: dir },
});

describe('data download: the request cache', () => {
  test('round 112: --overwrite asks again for its own chunks and keeps the entries of every other run in the manifest (it used to write the file anew with this run alone)', async () => {
    const dataFolder = path.join(dir, 'data');
    const first = await run('AAPL', false);
    expect(first.requests).toBe(1);
    const aapl = Object.keys(readManifest(dataFolder));
    expect(aapl).toEqual(['one.data.mjs|Equity|usa|AAPL|Trade|Daily|2013-01-02|2013-01-31']);
    // a second ticker with --overwrite: asked (its chunk is new anyway), recorded, and AAPL's entry still there
    const second = await run('SPY', true);
    expect(second.requests).toBe(1);
    expect(second.skipped).toBe(0);
    expect(Object.keys(readManifest(dataFolder)).sort()).toEqual([...aapl, 'one.data.mjs|Equity|usa|SPY|Trade|Daily|2013-01-02|2013-01-31'].sort());
    // AAPL again without --overwrite: the chunk is still known, the provider is not asked
    const third = await run('AAPL', false);
    expect(third.requests).toBe(0);
    expect(third.skipped).toBe(1);
    // AAPL with --overwrite: asked again, both entries stay
    const fourth = await run('AAPL', true);
    expect(fourth.requests).toBe(1);
    expect(Object.keys(readManifest(dataFolder)).length).toBe(2);
  });

  test('a manifest that is not JSON reads as empty, writeManifest creates the folder', () => {
    const folder = path.join(dir, 'fresh', 'data');
    expect(readManifest(folder)).toEqual({});
    writeManifest(folder, { a: 1 });
    expect(JSON.parse(fs.readFileSync(path.join(folder, MANIFEST_NAME), 'utf8'))).toEqual({ a: 1 });
    fs.writeFileSync(path.join(folder, MANIFEST_NAME), '{oops');
    expect(readManifest(folder)).toEqual({});
  });
});
