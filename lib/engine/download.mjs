/**
 * Synchronous HTTP download used by the wasm engine.
 *
 * LEAN's synchronous download paths (IDownloadProvider.DownloadBytes used by RemoteFileSubscriptionStreamReader for remote
 * custom data, QCAlgorithm.Download) are routed to the JS host as `Host.Download`. The request runs on the helper worker of
 * sync-http.mjs while the engine thread waits, so the C# call stays synchronous without spawning a process per download.
 */
import { requestSync } from './sync-http.mjs';

/**
 * @param {string} url
 * @param {string} headersJson JSON object of request headers
 * @param {string} userName basic auth user (empty for none)
 * @param {string} password basic auth password
 * @param {{timeoutMs?: number, log?: (level: string, message: string) => void}} [options]
 * @returns {Uint8Array} response body, empty on failure (LEAN retries in DownloadBytesWithRetry)
 */
export function downloadSync(url, headersJson, userName, password, options = {}) {
  const timeoutMs = options.timeoutMs ?? 120_000;
  try {
    const headers = headersJson ? JSON.parse(headersJson) : {};
    // as LEAN's Api.DownloadBytes: credentials go as basic auth when either is given, and a request without a user agent of
    // its own carries LEAN's (some servers refuse a request with a query string and no user agent)
    if (userName || password) headers['Authorization'] = 'Basic ' + Buffer.from(`${userName ?? ''}:${password ?? ''}`).toString('base64');
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) headers['User-Agent'] = 'QCAlgorithm.Download(): User Agent Header';
    const response = requestSync({ method: 'GET', url, headers, timeoutMs });
    if (response.status < 200 || response.status >= 300) {
      options.log?.('error', `download failed for ${url}: HTTP ${response.status} ${response.statusText}`);
      return new Uint8Array(0);
    }
    return response.body;
  } catch (error) {
    options.log?.('error', `download failed for ${url}: ${error.message}`);
    return new Uint8Array(0);
  }
}
