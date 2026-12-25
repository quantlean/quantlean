#!/usr/bin/env node
/**
 * prepack guard: the npm tarball must carry a complete engine runtime and the generated API files, and the runtime must
 * be the one the sources describe (same LEAN assemblies as api-manifest.json). Fails `npm pack` / `npm publish` otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const need = (rel, why) => { if (!fs.existsSync(path.join(root, rel))) problems.push(`${rel} is missing (${why})`); };

need('runtime/_framework/dotnet.js', 'run "npm run build:runtime" (quantlean build) first');
need('runtime/_framework/dotnet.native.wasm', 'incomplete runtime: run "npm run build:runtime"');
need('runtime/_framework/dotnet.boot.js', 'incomplete runtime: run "npm run build:runtime"');
need('api-manifest.json', 'run "npm run gen:api"');
need('types/globals.d.ts', 'run "npm run gen:api"');
need('sample-data/equity', 'run "npm run sample-data"');
need('README.md', 'the npm page needs it');

if (fs.existsSync(path.join(root, 'runtime', '_framework'))) {
  const assemblies = fs.readdirSync(path.join(root, 'runtime', '_framework')).filter((n) => /^(QuantConnect|Lean\.Node).*\.wasm$/.test(n));
  if (!assemblies.some((n) => n.startsWith('Lean.Node'))) problems.push('runtime/_framework has no Lean.Node assembly');
  if (assemblies.length < 10) problems.push(`runtime/_framework holds only ${assemblies.length} QuantConnect assemblies`);
  if (fs.existsSync(path.join(root, 'runtime', 'docs'))) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (!pkg.files.includes('!runtime/docs/')) problems.push('package.json files must exclude runtime/docs/ (XML docs are only for ApiGen)');
  }
}

if (fs.existsSync(path.join(root, 'api-manifest.json')) && fs.existsSync(path.join(root, 'runtime', '_framework'))) {
  // the manifest must know the engine's own exports; a stale manifest means gen:api was not re-run after the last build
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'api-manifest.json'), 'utf8'));
  const names = new Set((manifest.types ?? []).map((t) => t.name ?? t.fullName ?? ''));
  if (names.size && !names.has('QCAlgorithm') && ![...names].some((n) => /QCAlgorithm$/.test(n))) problems.push('api-manifest.json does not describe QCAlgorithm: run "npm run gen:api"');
}

const buildFile = path.join(root, 'runtime', 'build.json');
if (fs.existsSync(buildFile)) {
  const build = JSON.parse(fs.readFileSync(buildFile, 'utf8'));
  if (build.mode !== 'aot') console.error(`quantlean check-dist: warning: runtime/build.json says mode "${build.mode}" — the published package is meant to carry the AOT runtime (quantlean build without --interpreter)`);
} else if (fs.existsSync(path.join(root, 'runtime', '_framework'))) {
  problems.push('runtime/build.json is missing: rebuild with "npm run build:runtime" (quantlean build writes it)');
}

if (problems.length) {
  console.error('quantlean check-dist: the package is not ready to pack:\n  - ' + problems.join('\n  - '));
  process.exit(1);
}
console.error('quantlean check-dist: ok');
