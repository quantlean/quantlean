/**
 * ClientLoader: executes the user's strategy code with the LEAN API coming from globalThis (what `from AlgorithmImports import *`
 * gives Python algorithms). Port of the @backtest-kit/cli loader to the LEAN domain:
 *   - the entry file is read from disk, transpiled with Babel (TS/TSX/ESM → CommonJS) and run through vm.compileFunction with its own
 *     `require`, `module`, `exports`, `__filename`, `__dirname`;
 *   - `require` resolution order: alias table (config/alias.config) → 'quantlean' | 'lean' | 'AlgorithmImports' → the Lean namespace →
 *     relative and absolute paths → tsconfig.json `paths` →
 *     './' and '../' → child load (CommonJS cache by absolute path, cycles get the partially filled exports) → a bare name that is a
 *     top level folder of the project or the workspace (except backtests, live, optimizations, modules, config, node_modules, data,
 *     storage) → folder alias (index.* or a sub path) → Node builtins and node_modules through createRequire(<project>).
 *   - file names resolve like in @backtest-kit/cli (resolve.mjs): folder/index.*, the name as written (+ extensions), the name
 *     without its extension (+ extensions), so `./x`, `./x.ts`, `./x.js` (tsc style) and `./folder` (barrel) all reach x.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { transpile } from './transpile.mjs';
import { MODULE_EXTENSIONS, resolveModulePath, isDirectory, isFile } from './resolve.mjs';
import { registerTypeScriptRequire } from './override-module.mjs';

export const RESERVED_FOLDERS = new Set(['backtests', 'live', 'optimizations', 'modules', 'config', 'node_modules', 'data', 'storage']);
export const LIBRARY_NAMES = new Set(['quantlean', 'lean', 'AlgorithmImports']); // the npm package, plus the Python spelling
export const RESOLVE_EXTENSIONS = MODULE_EXTENSIONS;

export class ClientLoader {
  /**
   * @param {object} o
   * @param {string} o.projectDir     folder of the strategy (relative imports and node_modules resolve from here)
   * @param {string} [o.workspaceDir] folder holding lean.json (its top level folders are importable by name too)
   * @param {Record<string, any>} [o.aliases] module name → exports (from config/alias.config)
   * @param {any} [o.library]        what 'quantlean' resolves to (default globalThis.Lean)
   * @param {Map<string, object>} [o.cache] shared module cache (child loaders reuse the parent's)
   */
  constructor({ projectDir, workspaceDir, aliases = {}, library, cache } = {}) {
    if (!projectDir) throw new Error('ClientLoader: projectDir is required');
    this.projectDir = path.resolve(projectDir);
    this.workspaceDir = workspaceDir ? path.resolve(workspaceDir) : null;
    this.aliases = aliases;
    this.library = library;
    this.cache = cache ?? new Map();
    this.nodeRequire = createRequire(path.join(this.projectDir, 'package.json'));
    this.tsPaths = readTsPaths(this.projectDir);
    registerTypeScriptRequire(); // node_modules code (and createRequire users) can require .ts files and .js-suffixed TS imports too
  }

  /** Loads a file and returns its module.exports */
  load(file) {
    const abs = this.resolveFile(path.resolve(this.projectDir, file));
    if (!abs) throw new Error(`quantlean: cannot find ${file}`);
    return this.loadFile(abs);
  }

  loadFile(abs) {
    const cached = this.cache.get(abs);
    if (cached) return cached.exports;
    const module = { id: abs, filename: abs, exports: {}, loaded: false, children: [] };
    this.cache.set(abs, module);
    try {
      if (abs.endsWith('.json')) {
        module.exports = JSON.parse(fs.readFileSync(abs, 'utf8'));
      } else {
        const source = fs.readFileSync(abs, 'utf8');
        const code = transpile(source, abs);
        const fn = vm.compileFunction(code, ['exports', 'require', 'module', '__filename', '__dirname'], { filename: abs });
        fn.call(module.exports, module.exports, this.requireFrom(abs), module, abs, path.dirname(abs));
      }
      module.loaded = true;
      return module.exports;
    } catch (e) {
      this.cache.delete(abs);
      throw e;
    }
  }

  /** The `require` handed to a module */
  requireFrom(fromFile) {
    const fromDir = path.dirname(fromFile);
    const req = (id) => {
      if (Object.prototype.hasOwnProperty.call(this.aliases, id)) return this.aliases[id];
      if (LIBRARY_NAMES.has(id)) return this.libraryExports(id);
      if (id.startsWith('./') || id.startsWith('../') || id === '.' || id === '..') {
        const target = this.resolveFile(path.resolve(fromDir, id));
        if (!target) throw notFound(id, fromFile);
        return this.loadFile(target);
      }
      if (path.isAbsolute(id)) {
        const target = this.resolveFile(id);
        if (!target) throw notFound(id, fromFile);
        return this.loadFile(target);
      }
      if (!isBuiltin(id)) {
        const mapped = this.resolveTsPaths(id) ?? this.resolveFolderAlias(id);
        if (mapped) return this.loadFile(mapped);
      }
      return this.nodeRequire(id);
    };
    req.resolve = (id) => {
      if (id.startsWith('.') || path.isAbsolute(id)) {
        const target = this.resolveFile(path.resolve(fromDir, id));
        if (!target) throw notFound(id, fromFile);
        return target;
      }
      return this.resolveTsPaths(id) ?? this.resolveFolderAlias(id) ?? this.nodeRequire.resolve(id);
    };
    req.cache = Object.create(null);
    return req;
  }

  libraryExports(id) {
    const lib = this.library ?? globalThis.Lean;
    if (!lib) throw new Error(`quantlean: '${id}' is only available when the strategy runs under the quantlean CLI (the LEAN runtime is not loaded)`);
    return lib;
  }

  /** `compilerOptions.paths` of the project's tsconfig.json (`"@lib/*": ["lib/*"]`), relative to its baseUrl, as the editor resolves them */
  resolveTsPaths(id) {
    if (!this.tsPaths) return null;
    for (const [pattern, targets] of this.tsPaths.entries) {
      const star = pattern.indexOf('*');
      let captured;
      if (star < 0) {
        if (id !== pattern) continue;
        captured = '';
      } else {
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (id.length < prefix.length + suffix.length || !id.startsWith(prefix) || !id.endsWith(suffix)) continue;
        captured = id.slice(prefix.length, id.length - suffix.length);
      }
      for (const target of targets) {
        const resolved = this.resolveFile(path.resolve(this.tsPaths.baseDir, target.replace('*', captured)));
        if (resolved) return resolved;
      }
    }
    return null;
  }

  /** `shared` → <project>/shared/index.ts, `shared/util/x` → <project>/shared/util/x.ts (then the workspace) */
  resolveFolderAlias(id) {
    const [head, ...rest] = id.split('/');
    if (!head || head.startsWith('@') || RESERVED_FOLDERS.has(head)) return null;
    for (const root of [this.projectDir, this.workspaceDir]) {
      if (!root) continue;
      const folder = path.join(root, head);
      if (!isDirectory(folder)) continue;
      const target = this.resolveFile(rest.length ? path.join(folder, ...rest) : folder);
      if (target) return target;
    }
    return null;
  }

  /** folder/index.* → the name as written (+ extensions) → the name without its extension (+ extensions); see resolve.mjs */
  resolveFile(p) {
    return resolveModulePath(p);
  }
}

/**
 * The `paths` table of <project>/tsconfig.json, or null when there is none: `{ baseDir, entries: [[pattern, targets]] }`, patterns
 * with a `*` after the exact ones (longest prefix first), targets relative to `baseUrl` (default: the tsconfig's folder).
 * tsconfig.json may carry comments and trailing commas; `extends` is not followed.
 */
export function readTsPaths(projectDir) {
  const file = path.join(projectDir, 'tsconfig.json');
  if (!isFile(file)) return null;
  let config;
  try {
    config = JSON.parse(stripJsonComments(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    throw new Error(`${file}: not valid JSON (${e.message})`);
  }
  const options = config?.compilerOptions ?? {};
  if (!options.paths || typeof options.paths !== 'object') return null;
  const baseDir = path.resolve(projectDir, options.baseUrl ?? '.');
  const entries = Object.entries(options.paths)
    .filter(([, targets]) => Array.isArray(targets) && targets.every((t) => typeof t === 'string'))
    .sort(([a], [b]) => (a.includes('*') ? 1 : 0) - (b.includes('*') ? 1 : 0) || b.indexOf('*') - a.indexOf('*'));
  return entries.length ? { baseDir, entries } : null;
}

/** removes // and block comments outside strings and trailing commas before } or ] */
function stripJsonComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') { if (text[j] === '\\') j++; j++; }
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function notFound(id, from) {
  const e = new Error(`Cannot find module '${id}' imported from ${from}`);
  e.code = 'MODULE_NOT_FOUND';
  return e;
}

/**
 * Finds the strategy class in a loaded module, like lean-cli derives algorithm-type-name: the module itself when it is the class
 * (CommonJS `module.exports = Strategy`), `default`, else the only export extending
 * QCAlgorithm, else the export named `className`. With no candidate the source is searched for `class X extends QCAlgorithm`
 * to tell the user which class to export.
 */
export function pickAlgorithmClass(moduleExports, { className, QCAlgorithm = globalThis.QCAlgorithm, source, file } = {}) {
  const isAlgorithm = (v) => typeof v === 'function' && QCAlgorithm && (v === QCAlgorithm || v.prototype instanceof QCAlgorithm);
  // CommonJS `module.exports = Strategy`: the module object is the class itself
  if (isAlgorithm(moduleExports) && (!className || moduleExports.name === className)) return moduleExports;
  if (className) {
    if (typeof moduleExports?.[className] === 'function') return moduleExports[className];
    if (isAlgorithm(moduleExports?.default) && moduleExports.default.name === className) return moduleExports.default;
    throw new Error(`${file ?? 'the strategy module'} does not export a class named '${className}' (algorithm-type-name)`);
  }
  if (isAlgorithm(moduleExports?.default)) return moduleExports.default;
  let candidates = [...new Set(Object.values(moduleExports ?? {}).filter(isAlgorithm))];
  // a user's base strategy (export abstract class BaseStrategy extends QCAlgorithm) next to the strategy built on it: the
  // leaf class is the algorithm, a class that another export extends is a base
  if (candidates.length > 1) candidates = candidates.filter((c) => !candidates.some((other) => other !== c && other.prototype instanceof c));
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new Error(`${file ?? 'the strategy module'} exports several QCAlgorithm classes (${candidates.map((c) => c.name).join(', ')}); set "algorithm-type-name" in config.json`);
  }
  const m = source ? /class\s+(\w+)\s+extends\s+QCAlgorithm\b/.exec(source) : null;
  if (m) throw new Error(`${file ?? 'the strategy module'} defines class ${m[1]} extends QCAlgorithm but does not export it: export the class (export class ${m[1]} ... or export default)`);
  throw new Error(`${file ?? 'the strategy module'} exports no class extending QCAlgorithm (export the class)`);
}
