#!/usr/bin/env node
/**
 * Clones QuantConnect/Lean at the pinned commit (lean/patches/UPSTREAM) into lean/upstream (if missing)
 * and applies lean/patches/lean-browser.patch.
 *
 *   node scripts/apply-patches.mjs [--check]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const upstream = path.join(repoRoot, 'lean', 'upstream');
const patchesDir = path.join(repoRoot, 'lean', 'patches');
const patch = path.join(patchesDir, 'lean-browser.patch');
const commit = fs.readFileSync(path.join(patchesDir, 'UPSTREAM'), 'utf8').trim();
const check = process.argv.includes('--check');

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

if (!fs.existsSync(path.join(upstream, '.git'))) {
  fs.mkdirSync(upstream, { recursive: true });
  run('git', ['init', '-q', upstream]);
  // the patches and LEAN's data files (CSV map/factor files, market hours) are LF: no conversion on a Windows git with autocrlf=true
  run('git', ['-C', upstream, 'config', 'core.autocrlf', 'false']);
  run('git', ['-C', upstream, 'remote', 'add', 'origin', 'https://github.com/QuantConnect/Lean.git']);
  run('git', ['-C', upstream, 'fetch', '--depth', '1', 'origin', commit]);
  run('git', ['-C', upstream, 'checkout', '-q', 'FETCH_HEAD']);
}

const head = execFileSync('git', ['-C', upstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== commit) {
  console.error(`lean/upstream is at ${head}, patches are for ${commit}`);
  process.exit(1);
}

if (check) {
  run("git", ["-C", upstream, "apply", "--check", path.resolve(patch)]);
  console.log('patch applies cleanly');
} else {
  const dirty = execFileSync('git', ['-C', upstream, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
  if (dirty) {
    console.error('lean/upstream has local modifications; reset it (git -C lean/upstream checkout -- . && git -C lean/upstream clean -fd) before applying');
    process.exit(1);
  }
  run("git", ["-C", upstream, "apply", path.resolve(patch)]);
  console.log(`applied ${path.relative(repoRoot, patch)} on ${commit}`);
}
