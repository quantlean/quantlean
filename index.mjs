/**
 * quantlean — QuantConnect LEAN for Node.js (TypeScript strategies, the LEAN engine compiled to WebAssembly, lean-cli compatible CLI `quantlean`).
 *
 * Inside a strategy the LEAN API is global and `import ... from 'quantlean'` resolves to it (the strategy loader); this module is what
 * the package exports to ordinary Node code: the live-trading base classes and helpers (`quantlean/live`) and the package version.
 * The command line lives in bin/quantlean.mjs.
 */
import { createRequire } from 'node:module';

export { LeanDataProvider, toMillis } from './lib/live/data-provider.mjs';
export { LeanBrokerage } from './lib/live/brokerage.mjs';
export { readZipEntries, readLeanCsv, zonedTimeToUtc, tzOffsetMs } from './lib/live/zip.mjs';
export { LIVE_EXPORTS, LIVE_ALIASES } from './lib/live/exports.mjs';

export const name = 'quantlean';
export const version = createRequire(import.meta.url)('./package.json').version;
