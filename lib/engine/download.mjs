/**
 * Synchronous HTTP download used by the wasm engine.
 *
 * The Mono runtime in browser-wasm is single threaded and System.Net.Http is async only, so LEAN's synchronous
 * download paths (IDownloadProvider.DownloadBytes used by RemoteFileSubscriptionStreamReader for remote custom data,
 * QCAlgorithm.Download) are routed to the JS host. The host blocks the event loop with a child process that performs
 * the fetch and writes the body to stdout, which keeps the C# call synchronous.
 */
import { execFileSync } from 'node:child_process';

const FETCH_SCRIPT = `
const [url, headersJson, userName, password, timeoutMs] = process.argv.slice(1);
const headers = JSON.parse(headersJson || '{}');
if (userName) headers['Authorization'] = 'Basic ' + Buffer.from(userName + ':' + password).toString('base64');
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), Number(timeoutMs) || 120000);
fetch(url, { headers, redirect: 'follow', signal: controller.signal }).then(async (response) => {
  clearTimeout(timer);
  if (!response.ok) {
    process.stderr.write('HTTP ' + response.status + ' ' + response.statusText);
    process.exit(2);
  }
  const body = Buffer.from(await response.arrayBuffer());
  process.stdout.write(body);
}).catch((error) => {
  clearTimeout(timer);
  process.stderr.write(String(error && error.cause ? error.cause.message || error.message : error.message || error));
  process.exit(3);
});
`;

/**
 * @param {string} url
 * @param {string} headersJson JSON object of request headers
 * @param {string} userName basic auth user (empty for none)
 * @param {string} password basic auth password
 * @param {{timeoutMs?: number, log?: (level: string, message: string) => void}} [options]
 * @returns {Uint8Array} response body, empty on failure
 */
export function downloadSync(url, headersJson, userName, password, options = {}) {
  const timeoutMs = options.timeoutMs ?? 120_000;
  try {
    const body = execFileSync(
      process.execPath,
      ['-e', FETCH_SCRIPT, url, headersJson ?? '{}', userName ?? '', password ?? '', String(timeoutMs)],
      { maxBuffer: 1024 * 1024 * 1024, timeout: timeoutMs + 10_000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  } catch (error) {
    const detail = error.stderr ? error.stderr.toString().trim() : error.message;
    options.log?.('error', `download failed for ${url}: ${detail}`);
    return new Uint8Array(0);
  }
}
