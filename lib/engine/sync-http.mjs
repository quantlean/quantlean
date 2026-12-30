/**
 * Synchronous HTTP for the wasm engine thread.
 *
 * The Mono runtime in browser-wasm is single threaded and System.Net.Http is asynchronous only, while LEAN blocks on HTTP
 * (`HttpClient.SendAsync(...).Result` in the signal exports, `DownloadData`, the REST subscription transport, and the
 * IDownloadProvider used for remote custom data). The C# side therefore calls the host (`Host.HttpRequest`, `Host.Download`)
 * and the host must answer before it returns. A helper worker thread performs the fetch; the calling thread parks in
 * Atomics.wait on a shared Int32 and reads the answer with receiveMessageOnPort (the synckit pattern, see
 * lib/live/sync-bridge.mjs). The worker is created on first use, lives for the process (or the engine worker) and is unref'd,
 * so it never keeps the process alive. Node allows Atomics.wait both in worker threads and in the main thread.
 */
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const WORKER_DEAD = 2;

const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const signal = new Int32Array(workerData.sab);
const port = workerData.port;
// a crash of this thread must wake the engine thread parked on the signal: it would otherwise wait the full timeout
// (and the thread ends: a live thread with the marker would have it overwritten by the next request)
const dead = () => { Atomics.store(signal, 0, ${WORKER_DEAD}); Atomics.notify(signal, 0); setTimeout(() => process.exit(1), 10).unref(); };
process.on('uncaughtException', dead);
process.on('unhandledRejection', dead);
port.on('message', async ({ id, method, url, headers, body, timeoutMs }) => {
  let reply;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const init = { method, headers, redirect: 'follow', signal: controller.signal };
      if (body && body.byteLength > 0 && method !== 'GET' && method !== 'HEAD') init.body = body;
      const response = await fetch(url, init);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const responseHeaders = {};
      response.headers.forEach((value, name) => { responseHeaders[name] = value; });
      reply = { id, ok: true, status: response.status, statusText: response.statusText, headers: responseHeaders, body: bytes };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const cause = error && error.cause ? error.cause.message || String(error.cause) : null;
    reply = { id, ok: false, error: (error && error.name === 'AbortError') ? 'timed out after ' + timeoutMs + ' ms' : (error && error.message) || String(error), cause };
  }
  port.postMessage(reply, reply.ok ? [reply.body.buffer] : []);
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
`;

let shared = null;

function ensureWorker() {
  if (shared) return shared;
  const channel = new MessageChannel();
  const sab = new SharedArrayBuffer(4);
  const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: { sab, port: channel.port2 }, transferList: [channel.port2] });
  worker.unref();
  channel.port1.unref?.();
  const signal = new Int32Array(sab);
  const gone = () => { Atomics.store(signal, 0, WORKER_DEAD); Atomics.notify(signal, 0); if (shared?.worker === worker) shared = null; };
  worker.on('error', (error) => { gone(); process.emitWarning(`sync-http worker failed: ${error.message}`); });
  worker.on('exit', gone);
  shared = { worker, port: channel.port1, signal, sleeper: new Int32Array(new SharedArrayBuffer(4)), nextId: 1 };
  return shared;
}

/**
 * Performs an HTTP request and blocks until the response is in.
 *
 * @param {object} request
 * @param {string} [request.method='GET']
 * @param {string} request.url
 * @param {Record<string, string>} [request.headers]
 * @param {Uint8Array|null} [request.body]
 * @param {number} [request.timeoutMs=120000]
 * @returns {{status: number, statusText: string, headers: Record<string, string>, body: Uint8Array}}
 * @throws {Error} when the request could not be made (network error, timeout); an HTTP error status is a normal response
 */
export function requestSync({ method = 'GET', url, headers = {}, body = null, timeoutMs = 120_000 }) {
  const state = ensureWorker();
  const id = state.nextId++;
  // the HTTP thread died: the next request starts a fresh one; this one fails now instead of waiting the full timeout. Checked
  // before the signal is reset: the thread may have died since the last request while its `exit` event is still queued
  const dead = () => { if (Atomics.load(state.signal, 0) !== WORKER_DEAD) return; if (shared === state) shared = null; throw new Error(`${method} ${url}: the HTTP worker died`); };
  dead();
  // reset only from the answered state, so that a dead marker written since the check stays and is seen now (round 105)
  Atomics.compareExchange(state.signal, 0, 1, 0);
  dead();
  const payload = body && body.byteLength > 0 ? new Uint8Array(body) : null; // own copy: the original may be wasm memory
  state.port.postMessage({ id, method: method.toUpperCase(), url, headers, body: payload, timeoutMs }, payload ? [payload.buffer] : []);
  const deadline = Date.now() + timeoutMs + 5_000;
  const blocking = globalThis.__quantleanEngineBlocking;
  blocking?.begin(`http ${method} ${url}`);
  try {
    const waited = Atomics.wait(state.signal, 0, 0, timeoutMs + 5_000);
    dead();
    if (waited === 'timed-out') throw new Error(`${method} ${url}: no answer from the HTTP worker within ${Math.round((timeoutMs + 5_000) / 1000)} s`);
    for (;;) {
      const entry = receiveMessageOnPort(state.port);
      if (!entry) {
        // the worker signals right after postMessage, but under load the message can take a moment to become visible on
        // this side of the channel (seen with eight engine workers in one process): poll for it until the deadline
        dead();
        if (Date.now() > deadline) throw new Error(`${method} ${url}: the HTTP worker signalled without an answer`);
        Atomics.wait(state.sleeper, 0, 0, 1);
        continue;
      }
      const m = entry.message;
      if (m.id !== id) continue; // a late answer of an earlier timed out request
      if (!m.ok) {
        const error = new Error(`${method} ${url}: ${m.error}${m.cause ? ` (${m.cause})` : ''}`);
        error.cause = m.cause;
        throw error;
      }
      return { status: m.status, statusText: m.statusText, headers: m.headers, body: m.body };
    }
  } finally {
    blocking?.end();
  }
}

/**
 * Host import for C# (`Host.HttpRequest`): JSON in, JSON out, body as base64 in both directions.
 *
 * @param {string} method
 * @param {string} url
 * @param {string} headersJson JSON object of request headers
 * @param {Uint8Array} body
 * @param {{timeoutMs?: number}} [options]
 * @returns {string} `{status, statusText, headers, body}` or `{error}`
 */
export function httpRequestForHost(method, url, headersJson, body, options = {}) {
  try {
    const headers = headersJson ? JSON.parse(headersJson) : {};
    const response = requestSync({ method, url, headers, body, timeoutMs: options.timeoutMs });
    return JSON.stringify({
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body: Buffer.from(response.body.buffer, response.body.byteOffset, response.body.byteLength).toString('base64'),
    });
  } catch (error) {
    return JSON.stringify({ error: error.message });
  }
}

/** Stops the helper worker (tests); a later request starts a new one */
export async function closeSyncHttp() {
  const state = shared;
  shared = null;
  if (state) await state.worker.terminate();
}
