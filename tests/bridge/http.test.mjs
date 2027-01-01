/**
 * HTTP from the wasm engine: the synchronous HTTP helper (worker + Atomics.wait), the Node HttpMessageHandler behind
 * HttpClient (LEAN blocks on SendAsync(...).Result), the download provider, and the managed SHA3-256 of VBaseSignalExport.
 * The echo server runs in its own worker thread because the requesting thread blocks while it waits.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { startEchoServer } from './helpers/echo-server.mjs';
import { requestSync, httpRequestForHost, closeSyncHttp } from '../../lib/engine/sync-http.mjs';
import { downloadSync } from '../../lib/engine/download.mjs';
import { bootRuntime } from '../../lib/engine/boot.mjs';
import { resolveRuntimeDir } from '../../lib/engine/runtime-path.mjs';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
let server;
beforeAll(async () => { server = await startEchoServer(); });
afterAll(async () => { server?.close(); await closeSyncHttp(); });

describe('synchronous HTTP helper', () => {
  test('GET/POST with headers and body, HTTP error statuses are responses, network errors and timeouts throw, the worker survives', () => {
    const get = requestSync({ url: `${server.base}/a`, headers: { Authorization: 'Bearer x' } });
    expect(get.status).toBe(200);
    expect(get.headers['x-echo']).toBe('yes');
    expect(JSON.parse(Buffer.from(get.body).toString())).toMatchObject({ method: 'GET', url: '/a', auth: 'Bearer x' });
    const post = JSON.parse(httpRequestForHost('POST', `${server.base}/p`, '{"Content-Type":"text/plain"}', new TextEncoder().encode('hello body')));
    expect(post.status).toBe(200);
    expect(JSON.parse(Buffer.from(post.body, 'base64').toString())).toMatchObject({ method: 'POST', ctype: 'text/plain', body: 'hello body' });
    expect(requestSync({ url: `${server.base}/status/503` }).status).toBe(503);
    expect(() => requestSync({ url: 'http://127.0.0.1:1/x' })).toThrow(/fetch failed/);
    expect(JSON.parse(httpRequestForHost('GET', 'http://127.0.0.1:1/x', '', new Uint8Array(0))).error).toMatch(/fetch failed/);
    expect(() => requestSync({ url: `${server.base}/slow`, timeoutMs: 300 })).toThrow(/timed out/);
    expect(requestSync({ url: `${server.base}/after` }).status).toBe(200);
  });

  test('eight threads requesting at once, each through its own helper: every answer arrives (the answer can lag the signal under load)', async () => {
    // an optimization runs several engine workers in one process; the first version threw "signalled without an answer"
    // when the message was not yet visible on the port right after the Atomics wake-up
    const code = `
      const { parentPort, workerData } = require('node:worker_threads');
      import(workerData.module).then(({ requestSync }) => {
        let ok = 0; const failures = [];
        for (let k = 0; k < workerData.count; k++) {
          try { if (requestSync({ url: workerData.base + '/t' + workerData.i + '/' + k, timeoutMs: 10000 }).status === 200) ok++; else failures.push('status'); }
          catch (e) { failures.push(e.message); }
        }
        parentPort.postMessage({ ok, failures });
      });`;
    const { Worker } = await import('node:worker_threads');
    const module = new URL('../../lib/engine/sync-http.mjs', import.meta.url).href;
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise((resolve, reject) => {
      const w = new Worker(code, { eval: true, workerData: { i, count: 150, base: server.base, module } });
      w.on('message', resolve); w.on('error', reject);
    })));
    expect(results.map((r) => r.failures).flat()).toEqual([]);
    expect(results.reduce((n, r) => n + r.ok, 0)).toBe(8 * 150);
  }, 120_000);

  test('downloadSync: basic auth header, empty body with a log line on HTTP errors and network errors', () => {
    const log = [];
    const body = downloadSync(`${server.base}/d`, '{}', 'user', 'secret', { log: (l, m) => log.push(`${l}: ${m}`) });
    expect(JSON.parse(Buffer.from(body).toString()).auth).toBe('Basic ' + Buffer.from('user:secret').toString('base64'));
    expect(downloadSync(`${server.base}/status/404`, '{}', '', '', { log: (l, m) => log.push(`${l}: ${m}`) }).length).toBe(0);
    expect(downloadSync('http://127.0.0.1:1/x', '{}', '', '', { log: (l, m) => log.push(`${l}: ${m}`) }).length).toBe(0);
    expect(log).toEqual([expect.stringMatching(/error: download failed .*HTTP 404/), expect.stringMatching(/error: download failed .*fetch failed/)]);
  });
});

describe('HttpClient inside the wasm engine', () => {
  let exports;
  beforeAll(async () => {
    ({ exports } = await bootRuntime(resolveRuntimeDir(), { log: () => {} }));
  }, 120_000);

  test('HttpClient.SendAsync(...).Result completes through NodeHttpHandler: status, reason, headers, body; failures surface as HttpRequestException', () => {
    const post = JSON.parse(exports.TestHttp('POST', `${server.base}/wasm`, '{"Authorization":"Bearer k"}', '{"x":1}'));
    expect(post).toMatchObject({ status: 200, reason: 'OK', contentType: 'application/json' });
    expect(JSON.parse(post.body)).toMatchObject({ method: 'POST', auth: 'Bearer k', ctype: 'application/json; charset=utf-8', body: '{"x":1}' });
    expect(JSON.parse(exports.TestHttp('GET', `${server.base}/status/503`, '', ''))).toMatchObject({ status: 503, reason: 'Service Unavailable', body: 'status body' });
    expect(JSON.parse(exports.TestHttp('GET', 'http://127.0.0.1:1/x', '', '')).error).toMatch(/fetch failed/);
    expect(exports.TestDownload(`${server.base}/csv`)).toBe('12 bytes');
    // round 110: the content headers reach HttpContent, so ReadAsString decodes by the charset the server named; a gzip body
    // arrives decoded with its wire headers (content-encoding, content-length) dropped; a redirect is followed; HEAD has no body
    expect(JSON.parse(exports.TestHttp('GET', `${server.base}/latin1`, '', ''))).toMatchObject({ status: 200, contentType: 'text/plain; charset=iso-8859-1', body: 'café' });
    const gzip = JSON.parse(exports.TestHttp('GET', `${server.base}/gzip`, '', ''));
    expect(gzip).toMatchObject({ status: 200, contentType: 'text/plain; charset=utf-8', body: 'hello' });
    expect(gzip.headers).toMatchObject({ 'x-plain-length': '5' });
    expect(gzip.headers).not.toHaveProperty('content-encoding');
    expect(JSON.parse(exports.TestHttp('GET', `${server.base}/redirect`, '', ''))).toMatchObject({ status: 200, contentType: 'text/csv', body: 'a,b\n1,2\n3,4\n' });
    expect(JSON.parse(exports.TestHttp('HEAD', `${server.base}/csv`, '', ''))).toMatchObject({ status: 200, body: '' });
  });

  test('managed SHA3-256 matches Node crypto (empty, short, one block minus one, one block, multi block)', () => {
    for (const text of ['', 'abc', 'YOUR COLLECTION', 'x'.repeat(135), 'y'.repeat(136), 'z'.repeat(1000)]) {
      expect(exports.TestSha3(text), `sha3(${text.length} chars)`).toBe(createHash('sha3-256').update(text).digest('hex'));
    }
  });
});

describe('algorithm downloads', () => {
  test('QCAlgorithm.download inside the engine worker: body, headers, empty string on HTTP errors', async () => {
    const name = 'HttpDownloadAlgorithm';
    const outputDir = path.join(runsRoot, 'bridge', name);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    process.env.QC_TEST_HTTP_BASE = server.base;
    const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, overrides: { 'debug-mode': false } });
    const packets = [];
    const result = await runBacktest({ config, algorithm: { entry: path.join(fixtures, `${name}.ts`) }, onLog: () => {}, onPacket: (type, packet) => packets.push({ type, packet }) });
    expect(packets.find((p) => p.type === 'RuntimeError')?.packet?.Message ?? '').toBe('');
    expect(result.summary.status).toBe('Completed');
    const log = fs.readFileSync(path.join(outputDir, `${name}-log.txt`), 'utf8');
    expect(log).toMatch(/downloaded 12 chars, first line 'a,b'/);
    expect(log).toMatch(/echo auth Bearer token-1 method GET/);
    expect(log).toMatch(/missing length 0/);
    expect(log).toMatch(new RegExp(`password only auth Basic ${Buffer.from(':secret').toString('base64')} ua QCAlgorithm\\.Download\\(\\): User Agent Header`));
    expect(log).toMatch(/own agent ua my-bot\/1\.0 auth null/);
  }, 180_000);
});
