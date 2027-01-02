#!/usr/bin/env node
/**
 * The coverage ledger of a code review (REVIEW-LEDGER.md): every source file of the engine bridge, the LEAN patch and the
 * Node side has a row, and a row carries what must hold in that file and the probe that showed it. A review without a row
 * per file is not finished; a row without a probe says so.
 *
 *   node scripts/review-ledger.mjs            prints the scope (path, lines) and the files without a row, exits 1 if any
 *   node scripts/review-ledger.mjs --skeleton  prints rows for the files without one, to paste into the ledger
 *
 * Scope: lean/Lean.Node (C#, hand-written), lean/patches, lib (the Node side), bin; not generated code, typings, JSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ledgerPath = path.join(root, 'REVIEW-LEDGER.md');
const files = execFileSync('git', ['ls-files', 'lean/Lean.Node', 'lean/patches', 'lib', 'bin'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter(Boolean)
  .filter((f) => !/\.(json|d\.ts|md|png|svg|ico|woff2?)$/.test(f) && !/\/Generated\//.test(f) && !/\.csproj$|\.props$|\.targets$/.test(f))
  .sort();
const lines = (f) => fs.readFileSync(path.join(root, f), 'utf8').split('\n').length;
const ledger = fs.existsSync(ledgerPath) ? fs.readFileSync(ledgerPath, 'utf8') : '';
const rows = new Set([...ledger.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]));
const missing = files.filter((f) => !rows.has(f));
const total = files.reduce((n, f) => n + lines(f), 0);
const covered = files.filter((f) => rows.has(f)).reduce((n, f) => n + lines(f), 0);
if (process.argv.includes('--skeleton')) {
  for (const f of missing) console.log(`| \`${f}\` | ${lines(f)} | | | not reviewed under this protocol |`);
  process.exit(0);
}
console.log(`scope: ${files.length} files, ${total} lines; rows: ${files.length - missing.length} files, ${covered} lines (${Math.round((covered / total) * 100)}%)`);
for (const f of missing) console.log(`  no row: ${f} (${lines(f)} lines)`);
process.exit(missing.length ? 1 : 0);
