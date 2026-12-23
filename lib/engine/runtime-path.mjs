import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Locates the published wasm runtime (folder with _framework/dotnet.js).
 * Order: QC_LEAN_RUNTIME env, user config "engine-runtime", <package>/runtime, the Lean.Node build output.
 */
export function resolveRuntimeDir(configured) {
  const candidates = [
    process.env.QC_LEAN_RUNTIME,
    configured,
    path.join(packageRoot, 'runtime'),
    path.join(packageRoot, 'lean', 'Lean.Node', 'bin', 'Release', 'net10.0', 'browser-wasm', 'AppBundle'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, '_framework', 'dotnet.js'))) return dir;
  }
  throw new Error(`qc-lean: engine runtime not found. Looked in:\n  ${candidates.join('\n  ')}\nRun "qc-lean build" or set QC_LEAN_RUNTIME.`);
}

export { packageRoot };
