/**
 * `quantlean data download`: a JavaScript data provider module (modules/<name>.data.ts with getHistory, the same contract as
 * a brokerage's history) answers history requests per symbol/data type/month; the engine (LeanDataWriter in wasm) writes
 * the bars/ticks as LEAN zip files into the data folder. Runs inside the engine worker (job 'download').
 */
import path from 'node:path';
import { ClientLoader } from '../loader/client-loader.mjs';
import { applyWorkspaceConfigs, loadDotEnv } from '../loader/project-env.mjs';
import { LIVE_ALIASES } from '../live/exports.mjs';
import { pickDataProvider } from '../live/data-provider.mjs';
import { packHistory, RESOLUTION_MS } from '../live/history.mjs';
import { zonedTimeToUtc } from '../live/zip.mjs';
import fs from 'node:fs';

/**
 * The request cache of `data download`: the chunks a provider has answered, in `<data-folder>/.quantlean-download.json`, so a
 * second run over the same range asks the provider nothing (every request may be billed or rate limited). A chunk is recorded
 * only once it lies fully in the past (the current month is asked again). --overwrite asks again for the chunks of its own run
 * and records them; the entries of other runs stay.
 */
export const MANIFEST_NAME = '.quantlean-download.json';

export function readManifest(dataFolder) {
  try { return JSON.parse(fs.readFileSync(path.join(dataFolder, MANIFEST_NAME), 'utf8')); } catch { return {}; }
}

export function writeManifest(dataFolder, manifest) {
  fs.mkdirSync(dataFolder, { recursive: true });
  fs.writeFileSync(path.join(dataFolder, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n');
}

/** the manifest key of a chunk: provider module, symbol, data type, resolution and the chunk's days */
export function chunkKey({ file, symbol, dataType, resolution, chunkStart, chunkEnd }) {
  return [path.basename(file), symbol.securityType, symbol.market, symbol.value, dataType, resolution, stamp(chunkStart), stamp(chunkEnd - DAY)].join('|');
}

/**
 * Calls the provider with retries: a thrown error (a network failure, an HTTP status the provider turned into an error) is
 * retried `retries` times with an exponential delay from `delayMs`; the last error is rethrown.
 */
export async function withRetries(fn, { retries = 3, delayMs = 1000, log = () => {}, label = 'request', sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      attempt++;
      if (attempt > retries) throw error;
      const wait = delayMs * 2 ** (attempt - 1);
      log('Trace', `data download: ${label} failed (${error?.message ?? error}); retry ${attempt} of ${retries} in ${wait} ms`);
      await sleep(wait);
    }
  }
}

export const DOWNLOAD_RESOLUTIONS = ['Tick', 'Second', 'Minute', 'Hour', 'Daily'];
export const DOWNLOAD_SECURITY_TYPES = ['Equity', 'Forex', 'Cfd', 'Future', 'Crypto', 'CryptoFuture', 'Option', 'Index', 'IndexOption', 'FutureOption'];
export const DATA_TYPES = ['Trade', 'Quote', 'OpenInterest'];
/** DefaultBrokerageModel.DefaultMarketMap */
export const DEFAULT_MARKETS = { Equity: 'usa', Option: 'usa', Index: 'usa', IndexOption: 'usa', Forex: 'oanda', Cfd: 'oanda', Crypto: 'coinbase', CryptoFuture: 'binance', Future: 'cme', FutureOption: 'cme' };

const DAY = 86_400_000;

/**
 * @param {object} o
 * @param {string} o.file           provider module file
 * @param {string[]} o.tickers
 * @param {string} o.securityType
 * @param {string} o.market
 * @param {string} o.resolution
 * @param {string[]} o.dataTypes    Trade | Quote | OpenInterest
 * @param {string} o.start          yyyyMMdd (inclusive)
 * @param {string} o.end            yyyyMMdd (inclusive)
 * @param {boolean} [o.overwrite]
 * @param {string} [o.workspaceDir]
 * @param {string} [o.projectDir]
 */
export async function runDownloadJob({ exports, config, log, download }) {
  const { file, tickers, securityType, market, resolution, dataTypes, start, end, overwrite, workspaceDir, projectDir, retries = 3, retryDelayMs = 1000 } = download;
  loadDotEnv({ workspaceDir, projectDir: projectDir ?? workspaceDir });
  const loader = new ClientLoader({ projectDir: projectDir ?? workspaceDir ?? path.dirname(file), workspaceDir, library: {}, aliases: { ...LIVE_ALIASES } });
  try { await applyWorkspaceConfigs(loader); } catch (e) { log('Trace', `data download: workspace configs skipped: ${e?.message ?? e}`); }
  const provider = pickDataProvider(loader.loadFile(file), file);
  if (typeof provider.getHistory !== 'function') throw new Error(`${path.basename(file)} has no getHistory(request): a historical data provider must answer history requests`);
  const dataFolder = config['data-folder'];
  const facade = {
    dataFolder, config, log,
    setTime() {}, step() {}, stop() {}, command() {}, get state() { return null; },
    pushTradeBars() { throw new Error('data download: pushing live data is not available, return the bars from getHistory'); },
    pushQuoteBars() { throw new Error('data download: pushing live data is not available, return the bars from getHistory'); },
    pushTicks() { throw new Error('data download: pushing live data is not available, return the ticks from getHistory'); },
  };
  provider.initialize?.(facade);
  const summary = { files: 0, points: 0, requests: 0, skipped: 0, retried: 0, failed: [], symbols: [] };
  // --overwrite asks the provider again for the chunks of this run; the manifest is still read, since the chunks this run
  // records join the ones of every other run (other tickers, data types, resolutions) instead of replacing the file with
  // this run's alone, which made the next plain run of the others ask their provider for everything again
  const manifest = readManifest(dataFolder);
  const now = Date.now();
  try {
    for (const ticker of tickers) {
      const info = JSON.parse(exports.SymbolInfo(JSON.stringify({ value: ticker, market, securityType })));
      const symbol = { value: info.value, id: info.id, market: info.market, securityType: info.securityType };
      summary.symbols.push(info.value);
      for (const dataType of dataTypes) {
        const tickType = dataType;
        const dataTypeName = resolution === 'Tick' ? 'Tick' : dataType === 'Quote' ? 'QuoteBar' : dataType === 'OpenInterest' ? 'OpenInterest' : 'TradeBar';
        let total = 0;
        for (const [chunkStart, chunkEnd] of chunks(start, end, resolution)) {
          const request = {
            symbol,
            start: zonedTimeToUtc(chunkStart, info.exchangeTimeZone),
            end: zonedTimeToUtc(chunkEnd, info.exchangeTimeZone),
            resolution,
            periodMs: RESOLUTION_MS[resolution],
            tickType,
            dataType: dataTypeName,
            includeExtendedMarketHours: true,
            exchangeTimeZone: info.exchangeTimeZone,
            dataTimeZone: info.dataTimeZone,
          };
          const key = chunkKey({ file, symbol, dataType, resolution, chunkStart, chunkEnd });
          const label = `${info.value} ${dataType} ${resolution} ${stamp(chunkStart)}..${stamp(chunkEnd - DAY)}`;
          if (!overwrite && manifest[key]) {
            summary.skipped++;
            total += manifest[key].points ?? 0;
            log('Trace', `data download: ${label}: already downloaded on ${manifest[key].completedAt} (${manifest[key].points} data points), skipped`);
            continue;
          }
          let answer;
          try {
            answer = await withRetries(() => { summary.requests++; return provider.getHistory(request); }, { retries, delayMs: retryDelayMs, log: (level, m) => { summary.retried++; log(level, m); }, label });
          } catch (error) {
            summary.failed.push({ label, error: String(error?.message ?? error) });
            log('Error', `data download: ${label}: ${error?.message ?? error} (after ${retries} retries)`);
            continue;
          }
          const packed = packHistory(request, answer);
          let count = 0;
          if (packed && packed.values.length) {
            const written = JSON.parse(exports.WriteData(JSON.stringify({ symbol, resolution, tickType, kind: packed.kind, exchangeTime: packed.exchangeTime, writePolicy: overwrite ? 'Overwrite' : 'Merge' }), Float64Array.from(packed.values)));
            count = written.count;
            total += count;
            summary.points += count;
            if (count) summary.files++;
            log('Trace', `data download: ${label}: ${count} data points${written.path ? ` → ${written.path}` : ''}`);
          }
          // the chunk is done: remembered when it lies fully in the past, so the next run over the same range asks nothing. A null
          // answer is "not available from this provider" by the contract, not "no data in the range" (an empty list is): it is
          // not remembered, or the next run would skip a chunk nobody has fetched (review of round 110)
          if (answer != null && chunkEnd <= now - DAY) {
            manifest[key] = { completedAt: new Date(now).toISOString(), points: count };
            writeManifest(dataFolder, manifest);
          }
        }
        if (!total) log('Trace', `data download: ${info.value} ${dataType} ${resolution}: the provider returned no data`);
      }
    }
  } finally {
    try { await provider.stop?.(); } catch {}
  }
  return summary;
}

/** [start, end) local midnight ms pairs: one chunk per calendar month for intraday data, the whole range otherwise */
export function chunks(start, end, resolution) {
  const s = dateMs(start);
  const e = dateMs(end) + DAY;
  if (resolution === 'Hour' || resolution === 'Daily') return [[s, e]];
  const out = [];
  let cursor = s;
  while (cursor < e) {
    const d = new Date(cursor);
    const next = Math.min(e, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    out.push([cursor, next]);
    cursor = next;
  }
  return out;
}

function dateMs(yyyymmdd) {
  const s = String(yyyymmdd);
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
}

function stamp(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}
