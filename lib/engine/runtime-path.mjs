import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Locates the published wasm runtime (folder with _framework/dotnet.js).
 * Order: QUANTLEAN_RUNTIME env, user config "engine-runtime", the Lean.Node publish output (a source checkout: the freshest
 * build wins over a stale runtime/ copy), <package>/runtime (the npm package).
 */
export function resolveRuntimeDir(configured) {
  const candidates = [
    process.env.QUANTLEAN_RUNTIME,
    configured,
    path.join(packageRoot, 'lean', 'Lean.Node', 'bin', 'Release', 'net10.0', 'browser-wasm', 'AppBundle'),
    path.join(packageRoot, 'runtime'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, '_framework', 'dotnet.js'))) return dir;
  }
  throw new Error(`quantlean: engine runtime not found. Looked in:\n  ${candidates.join('\n  ')}\nRun "quantlean build" or set QUANTLEAN_RUNTIME.`);
}

export { packageRoot };

/** build.json written by `quantlean build` next to _framework (mode aot|interpreter, builtAt, publishSeconds); null for a bundle without it */
export function readRuntimeBuild(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'build.json'), 'utf8')); } catch { return null; }
}

/** "DIR (aot, built 2026-01-01T00:00:00.000Z)" for --verbose lines */
export function describeRuntime(configured) {
  const dir = resolveRuntimeDir(configured);
  const build = readRuntimeBuild(dir);
  return build ? `${dir} (${build.mode}, built ${build.builtAt})` : `${dir} (no build.json: mode unknown)`;
}
