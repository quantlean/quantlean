/** what `import ... from 'quantlean/live'` resolves to inside strategies, data providers and brokerages */
import { LeanDataProvider, toMillis } from './data-provider.mjs';
import { LeanBrokerage } from './brokerage.mjs';
import { readZipEntries, readLeanCsv, zonedTimeToUtc, tzOffsetMs } from './zip.mjs';

export const LIVE_EXPORTS = { LeanDataProvider, LeanBrokerage, readZipEntries, readLeanCsv, zonedTimeToUtc, tzOffsetMs, toMillis };
/** ClientLoader aliases: `import ... from 'quantlean/live'` (and the former package name `qc-lean/live`) → LIVE_EXPORTS */
export const LIVE_ALIASES = { 'quantlean/live': LIVE_EXPORTS, 'qc-lean/live': LIVE_EXPORTS };
