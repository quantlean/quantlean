#!/usr/bin/env node
/**
 * ApiGen: dumps the public LEAN API through the wasm bridge (Interop.ApiManifest) and writes
 *   - api-manifest.json: types, members and overloads with structured type references, plus the global names
 *   - types/globals.d.ts: `declare global { namespace Lean { ... } const QCAlgorithm: ...; }` with camelCase members and JSDoc
 *
 * Usage: node scripts/gen-api.mjs [--runtime <AppBundle dir>] [--out <repo root>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootRuntime } from '../lib/engine/boot.mjs';
import { resolveRuntimeDir } from '../lib/engine/runtime-path.mjs';
import { NAMESPACE_PRIORITY, SYSTEM_TYPES, EXCLUDED_NAMES, HIDDEN_NAMESPACES } from '../lib/bridge/globals.mjs';
import { loadXmlDocs } from './lib/xmldoc.mjs';
import { emitTypings } from './lib/emit-dts.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const runtimeDir = resolveRuntimeDir(opt('--runtime'));
const outRoot = path.resolve(opt('--out', repoRoot));

const started = Date.now();
const { interop } = await bootRuntime(runtimeDir, { log: () => {} });
const raw = JSON.parse(interop.ApiManifest());
console.error(`manifest: ${raw.types.length} types in ${Date.now() - started} ms (LEAN ${raw.lean})`);

// --- global names: the same rule as lib/bridge/globals.mjs ---------------------------------------------------------
const priority = new Map(NAMESPACE_PRIORITY.map((ns, i) => [ns, i]));
const hidden = (ns) => HIDDEN_NAMESPACES.some((h) => ns === h || ns.startsWith(h + '.'));
const chosen = new Map();
for (const t of raw.types) {
  if (t.typeParams || hidden(t.ns) || t.declaringType) continue; // nested types are reached through their declaring type
  const rank = priority.get(t.ns) ?? 1000 + t.ns.length;
  const existing = chosen.get(t.name);
  if (!existing || rank < existing.rank) chosen.set(t.name, { fullName: t.fullName, rank });
}
const globals = [];
for (const [name, entry] of chosen) {
  if (EXCLUDED_NAMES.has(name)) continue;
  globals.push({ name, fullName: entry.fullName });
}
if (chosen.has('Symbol')) globals.push({ name: 'QCSymbol', fullName: chosen.get('Symbol').fullName });
for (const fullName of SYSTEM_TYPES) {
  const name = fullName.slice(fullName.lastIndexOf('.') + 1);
  if (!chosen.has(name) && !EXCLUDED_NAMES.has(name)) globals.push({ name, fullName });
}
globals.sort((a, b) => a.name.localeCompare(b.name));

// --- XML documentation --------------------------------------------------------------------------------------------
const docDirs = [path.resolve(runtimeDir, '..'), path.join(runtimeDir, 'docs')];
const docs = loadXmlDocs(docDirs);
console.error(`xml docs: ${docs.size} members from ${docDirs.filter((d) => fs.existsSync(d)).join(', ')}`);

// --- manifest ------------------------------------------------------------------------------------------------------
const manifest = {
  lean: raw.lean,
  generated: raw.generated,
  globals,
  leanNamespace: Object.fromEntries(Array.from(chosen, ([name, e]) => [name, e.fullName])),
  types: raw.types.filter((t) => !hidden(t.ns)),
};
fs.writeFileSync(path.join(outRoot, 'api-manifest.json'), JSON.stringify(manifest));
console.error(`api-manifest.json: ${manifest.types.length} types, ${globals.length} globals`);

// --- typings -------------------------------------------------------------------------------------------------------
const dts = emitTypings(manifest, docs);
fs.mkdirSync(path.join(outRoot, 'types'), { recursive: true });
fs.writeFileSync(path.join(outRoot, 'types', 'globals.d.ts'), dts);
console.error(`types/globals.d.ts: ${(dts.length / 1024 / 1024).toFixed(1)} MB in ${Date.now() - started} ms`);
process.exit(0);
