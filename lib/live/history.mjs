/**
 * History answers of JavaScript data providers/brokerages (getHistory) → the Float64Array layouts of the engine's data
 * pushes (see data-provider.mjs pack*). Shared by the brokerage transport (LEAN history requests) and `quantlean data download`.
 */
import { packTradeBars, packQuoteBars, packTicks } from './data-provider.mjs';

/**
 * @param {{resolution?: string, dataType?: string, tickType?: string, periodMs?: number}} request
 * @param {import('../../types/live').HistoryAnswer | Float64Array | number[]} answer
 * @returns {{kind: 'tradeBars'|'quoteBars'|'ticks'|null, values: number[], exchangeTime: boolean} | null}
 */
export function packHistory(request, answer) {
  if (answer == null) return null;
  const exchangeTime = !Array.isArray(answer) && !(answer instanceof Float64Array) && answer.exchangeTime === true;
  const rows = Array.isArray(answer) || answer instanceof Float64Array ? answer : (answer.bars ?? answer.ticks ?? answer.values ?? []);
  if (!rows.length) return { kind: null, values: [], exchangeTime };
  if (rows instanceof Float64Array || typeof rows[0] === 'number') return { kind: answer.kind ?? null, values: Array.from(rows), exchangeTime };
  const kind = (!Array.isArray(answer) && answer.kind) || historyKind(request);
  const packed = kind === 'ticks' ? packTicks(rows) : kind === 'quoteBars' ? packQuoteBars(rows, request.periodMs) : packTradeBars(rows, request.periodMs);
  return { kind, values: Array.from(packed), exchangeTime };
}

/** the data kind a request asks for: ticks for Tick resolution, quote bars for the Quote tick type, trade bars otherwise */
export function historyKind(request) {
  if (request.resolution === 'Tick') return 'ticks';
  if (request.dataType === 'QuoteBar' || request.tickType === 'Quote') return 'quoteBars';
  return 'tradeBars';
}

export const RESOLUTION_MS = { Tick: 0, Second: 1_000, Minute: 60_000, Hour: 3_600_000, Daily: 86_400_000 };
