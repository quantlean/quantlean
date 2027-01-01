#!/usr/bin/env node
/**
 * Exports the local modifications of lean/upstream (QuantConnect/Lean checkout) into lean/patches/lean-browser.patch
 * and records the upstream commit the patch applies to (lean/patches/UPSTREAM).
 *
 *   node scripts/export-patches.mjs
 *
 * Re-apply on a fresh clone with: node scripts/apply-patches.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstream = path.join(repoRoot, 'lean', 'upstream');
const patchesDir = path.join(repoRoot, 'lean', 'patches');

const git = (...args) => execFileSync('git', ['-C', upstream, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// untracked files are part of the patch too (intent-to-add keeps them out of the index content-wise), except what a run of
// LEAN's own test suite leaves behind in the checkout (Tests/failed-data-requests-<stamp>.txt): six of those, four of them
// empty, travelled in the patch until round 112 and were created on every fresh apply
const DEBRIS = [/^Tests\/failed-data-requests-\d+\.txt$/];
export const isDebris = (file) => DEBRIS.some((re) => re.test(file));
const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean).filter((f) => !isDebris(f));
if (untracked.length) git('add', '-N', '--', ...untracked);

const diff = git('diff', '--binary', '--no-color');
const head = git('rev-parse', 'HEAD').trim();

fs.mkdirSync(patchesDir, { recursive: true });
fs.writeFileSync(path.join(patchesDir, 'lean-browser.patch'), diff);
fs.writeFileSync(path.join(patchesDir, 'UPSTREAM'), `${head}\n`);

const files = git('diff', '--name-status').trim();
console.log(`upstream ${head}\n${files}\n→ ${path.relative(repoRoot, path.join(patchesDir, 'lean-browser.patch'))} (${diff.length} bytes)`);
