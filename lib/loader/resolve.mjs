/**
 * File name resolution of the loader, the same candidate list as GET_EXT_VARIANTS_FN of @backtest-kit/cli: a specifier written
 * the way TypeScript, CommonJS or ESM code writes it is resolved to a file on disk by trying, in order,
 *   1. a folder with a barrel: <spec>/index.<ext>          (import './widgets')
 *   2. the name as written, then with each extension:      (import './helper.ts', import './helper')
 *      <spec>, <spec>.<ext>
 *   3. the name without its extension, then with each one: (import './helper.js' → helper.ts, the ESM/tsc convention)
 *      <base>, <base>.<ext>
 * The extension order is .cjs .mjs .ts .tsx .mts .cts .js .jsx .json. Only a known extension is stripped in step 3
 * (`data.v2` keeps its dot). Everything that locates a module file goes through resolveModulePath: ClientLoader
 * (relative, absolute and folder-alias requires), config/*.config.*, modules/<name>.brokerage.* and modules/<name>.data.*,
 * the project entry file and the Node `require` hook for .ts files.
 */
import fs from 'node:fs';
import path from 'node:path';

export const MODULE_EXTENSIONS = ['.cjs', '.mjs', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.json'];
const KNOWN = new Set(MODULE_EXTENSIONS);

/** The candidate files for a specifier (absolute path without or with an extension), in resolution order */
export function extensionVariants(fileName) {
  const ext = path.extname(fileName);
  const base = KNOWN.has(ext.toLowerCase()) ? fileName.slice(0, -ext.length) : null;
  const result = [];
  for (const e of MODULE_EXTENSIONS) result.push(path.join(fileName, `index${e}`));
  result.push(fileName);
  for (const e of MODULE_EXTENSIONS) result.push(`${fileName}${e}`);
  if (base !== null) {
    result.push(base);
    for (const e of MODULE_EXTENSIONS) result.push(`${base}${e}`);
  }
  return [...new Set(result)];
}

/** The first candidate of extensionVariants(p) that is a file, or null */
export function resolveModulePath(p) {
  for (const candidate of extensionVariants(p)) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/** true when the specifier names a file rather than a bare module name: a path separator or a known extension */
export function looksLikePath(spec) {
  return spec.startsWith('.') || path.isAbsolute(spec) || spec.includes('/') || spec.includes('\\') || KNOWN.has(path.extname(spec).toLowerCase());
}

export function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
export function isDirectory(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
