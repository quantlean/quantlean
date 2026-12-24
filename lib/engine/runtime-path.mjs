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
