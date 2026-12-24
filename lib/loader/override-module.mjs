/**
 * Hooks into Node's own CommonJS loader, so that code the ClientLoader does not run itself (dependencies in node_modules,
 * `createRequire` users) sees the same world as the strategy:
 *   - overrideModule(name, exports): `require('<name>')` from any CommonJS consumer returns the given object instead of loading
 *     the package again (the CLI owns the single runtime instance). Same technique as @backtest-kit/cli: a synthetic entry in
 *     Module._cache plus a Module._resolveFilename hook.
 *   - registerTypeScriptRequire(): `.ts/.tsx/.mts/.cts/.jsx` files become requireable (Babel through transpile.mjs), and a
 *     relative/absolute request that Node cannot find is retried with the loader's extension variants (`./x.js` → x.ts,
 *     `./folder` → folder/index.ts), so plain `require` resolves like the ClientLoader does.
 */
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { transpile } from './transpile.mjs';
import { resolveModulePath, looksLikePath } from './resolve.mjs';

const overrides = new Map();
let resolveHooked = false;
let extensionsHooked = false;

function hookResolve() {
  if (resolveHooked) return;
  resolveHooked = true;
  const original = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    const direct = overrides.get(request);
    if (direct) return direct;
    try {
      return original.call(this, request, parent, ...rest);
    } catch (e) {
      if (e?.code !== 'MODULE_NOT_FOUND' || !extensionsHooked || typeof request !== 'string' || !looksLikePath(request)) throw e;
      const fromDir = parent?.filename ? path.dirname(parent.filename) : process.cwd();
      const hit = resolveModulePath(path.resolve(fromDir, request));
      if (!hit) throw e;
      return hit;
    }
  };
}

export function overrideModule(name, exportsValue) {
  const key = `quantlean-override:${name}`;
  const mod = new Module(key, null);
  mod.filename = key;
  mod.loaded = true;
  mod.exports = exportsValue;
  Module._cache[key] = mod;
  overrides.set(name, key);
  hookResolve();
}

export function isOverridden(name) {
  return overrides.has(name);
}

export const TYPESCRIPT_REQUIRE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.jsx'];

/** Makes Node's `require` load TypeScript (and JSX) files through Babel and resolve `.js` → `.ts` / folder barrels. Idempotent. */
export function registerTypeScriptRequire() {
  if (extensionsHooked) return;
  extensionsHooked = true;
  for (const ext of TYPESCRIPT_REQUIRE_EXTENSIONS) {
    Module._extensions[ext] = (module, filename) => {
      const source = fs.readFileSync(filename, 'utf8');
      module._compile(transpile(source, filename), filename);
    };
  }
  hookResolve();
}
