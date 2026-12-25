/**
 * Builds sample-data/ (what `quantlean init` copies into a new workspace) from the LEAN Data folder: the minimum for the
 * starter project (SPY minute + daily, map and factor files) and the databases every run needs (market hours, symbol properties).
 * Usage: node scripts/build-sample-data.mjs [--lean-root lean/upstream]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const leanRoot = argv.includes('--lean-root') ? path.resolve(argv[argv.indexOf('--lean-root') + 1]) : path.join(repoRoot, 'lean', 'upstream');
const dataRoot = path.join(leanRoot, 'Data');
const out = path.join(repoRoot, 'sample-data');

export const SAMPLE_DATA_ENTRIES = [
  'market-hours/market-hours.json', // the current format (market-hours-database.json is the deprecated one LEAN falls back to)
  'symbol-properties/symbol-properties-database.csv',
  'alternative/interest-rate/usa/interest-rate.csv', // risk-free rate for Sharpe, Sortino and PSR; without it LEAN logs an error and falls back to a default rate
  'equity/usa/map_files/spy.csv',
  'equity/usa/factor_files/spy.csv',
  'equity/usa/daily/spy.zip',
  'equity/usa/hour/spy.zip',
  'equity/usa/minute/spy', // folder: 2013-10-04 .. 2013-10-11 trade & quote bars (the starter project's dates)
];

fs.rmSync(out, { recursive: true, force: true });
let files = 0;
let bytes = 0;
const copy = (src, dst) => {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src)) copy(path.join(src, name), path.join(dst, name));
    return;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  files++;
  bytes += fs.statSync(dst).size;
};
for (const entry of SAMPLE_DATA_ENTRIES) {
  const src = path.join(dataRoot, entry);
  if (!fs.existsSync(src)) { console.error(`missing in LEAN data folder: ${entry}`); process.exit(1); }
  copy(src, path.join(out, entry));
}
fs.writeFileSync(path.join(out, 'README.md'), `# sample-data\n\nMinimal LEAN data set copied by \`quantlean init\` into the workspace's \`data/\` folder: SPY minute (2013-10-04 … 2013-10-11), hour and daily bars, SPY map/factor files, the market hours and symbol properties databases, and the US interest-rate file (risk-free rate for Sharpe, Sortino and PSR). Rebuilt from the LEAN repository (\`Data/\`) by \`node scripts/build-sample-data.mjs\`. Data © QuantConnect, see https://github.com/QuantConnect/Lean/tree/master/Data.\n`);
console.error(`sample-data: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
