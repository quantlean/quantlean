/**
 * `qc-lean data download`: a JavaScript data provider module (modules/<name>.data.ts with getHistory, the same contract as
 * a brokerage's history) answers history requests per symbol/data type/month; the engine (LeanDataWriter in wasm) writes
 * the bars/ticks as LEAN zip files into the data folder. Runs inside the engine worker (job 'download').
 */
import path from 'node:path';
import { ClientLoader } from '../loader/client-loader.mjs';
import { applyWorkspaceConfigs, loadDotEnv } from '../loader/project-env.mjs';
import { LIVE_EXPORTS } from '../live/exports.mjs';
import { pickDataProvider } from '../live/data-provider.mjs';
import { packHistory, RESOLUTION_MS } from '../live/history.mjs';
import { zonedTimeToUtc } from '../live/zip.mjs';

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
  const { file, tickers, securityType, market, resolution, dataTypes, start, end, overwrite, workspaceDir, projectDir } = download;
  loadDotEnv({ workspaceDir, projectDir: projectDir ?? workspaceDir });
  const loader = new ClientLoader({ projectDir: projectDir ?? workspaceDir ?? path.dirname(file), workspaceDir, library: {}, aliases: { 'qc-lean/live': LIVE_EXPORTS } });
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
  const summary = { files: 0, points: 0, requests: 0, symbols: [] };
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
          summary.requests++;
          const answer = await provider.getHistory(request);
          const packed = packHistory(request, answer);
          if (!packed || !packed.values.length) continue;
          const written = JSON.parse(exports.WriteData(JSON.stringify({ symbol, resolution, tickType, kind: packed.kind, exchangeTime: packed.exchangeTime, writePolicy: overwrite ? 'Overwrite' : 'Merge' }), Float64Array.from(packed.values)));
          total += written.count;
          summary.points += written.count;
          if (written.count) summary.files++;
          log('Trace', `data download: ${info.value} ${dataType} ${resolution} ${stamp(chunkStart)}..${stamp(chunkEnd - DAY)}: ${written.count} data points${written.path ? ` → ${written.path}` : ''}`);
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
