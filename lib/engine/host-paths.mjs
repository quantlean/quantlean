/**
 * Windows paths for the wasm runtime.
 *
 * The engine is .NET published for browser-wasm, a Unix-flavoured runtime: its Path class knows '/' as the separator and
 * roots a path at '/', and the Emscripten file system (NODERAWFS, which forwards every call to Node's fs) resolves paths
 * the POSIX way against FS.cwd(). On Windows the host hands it 'C:\Users\...': not rooted, so File.Exists fails, every
 * relative resolution builds 'D:\a\x/C:\Users\...', and the first LEAN static initializer that touches a folder throws
 * ("The type initializer for 'QuantConnect.Globals' threw an exception").
 *
 * The runtime therefore sees a POSIX view of the Windows file system: 'C:\Users\x' is '/C:/Users/x' and '\\server\share\x'
 * is '/UNC/server/share/x'. The host translates at the three places where paths cross:
 *   - the config file and the config path it passes to Init (translateConfig, toRuntimePath),
 *   - the fs calls the Emscripten glue makes (installRuntimeFs wraps the path arguments of Node's fs sync functions:
 *     a runtime path is turned back into a Windows path, anything else is left alone),
 *   - the working directory the glue reports (FS.cwd, which the runtime roots relative paths at).
 * JavaScript keeps using Windows paths everywhere else, including when it reads what the engine wrote.
 */
export const WINDOWS = process.platform === 'win32';

const DRIVE = /^[A-Za-z]:[\\/]/;
const UNC = /^\\\\[^\\]/;
// a runtime path as the engine spells it ('/C:/x', '/UNC/server/share/x') and as it arrives after Emscripten's PATH.normalize
// or PATH.join, which on a Windows host are Node's win32 path functions and turn the slashes around ('\C:\x',
// '\UNC\server\share\x'): mkdir, rmdir, rename and the other *at syscalls normalize, open and stat do not
const RUNTIME_DRIVE = /^[\\/][A-Za-z]:([\\/]|$)/;
const RUNTIME_UNC = /^[\\/]UNC[\\/][^\\/]/;

/** true when the string is an absolute Windows path (drive or UNC) */
export function isWindowsPath(p) { return typeof p === 'string' && (DRIVE.test(p) || UNC.test(p)); }

/** true when the string is the runtime's spelling of a Windows path */
export function isRuntimePath(p) { return typeof p === 'string' && (RUNTIME_DRIVE.test(p) || RUNTIME_UNC.test(p)); }

/** 'C:\Users\x' → '/C:/Users/x', '\\server\share\x' → '/UNC/server/share/x'; anything else unchanged */
export function toRuntimePath(p) {
  if (typeof p !== 'string') return p;
  if (DRIVE.test(p)) return '/' + p.replace(/\\/g, '/');
  if (UNC.test(p)) return '/UNC/' + p.slice(2).replace(/\\/g, '/');
  return p;
}

/** '/C:/Users/x' or '\\C:\\Users\\x' → 'C:\\Users\\x', '/UNC/server/share/x' → '\\\\server\\share\\x'; anything else unchanged */
export function fromRuntimePath(p) {
  if (typeof p !== 'string') return p;
  if (RUNTIME_DRIVE.test(p)) return p.slice(1).replace(/\//g, '\\');
  if (RUNTIME_UNC.test(p)) return '\\\\' + p.slice(5).replace(/\//g, '\\');
  return p;
}

/** a copy of an engine config (or any JSON value) with every absolute Windows path string spelled for the runtime */
export function translateConfig(value) {
  if (typeof value === 'string') return isWindowsPath(value) ? toRuntimePath(value) : value;
  if (Array.isArray(value)) return value.map(translateConfig);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, translateConfig(v)]));
  return value;
}

// the Node fs functions the Emscripten NODERAWFS glue calls, with the indexes of their path arguments
const PATH_ARGS = {
  accessSync: [0], existsSync: [0], openSync: [0], mkdirSync: [0], readdirSync: [0], rmdirSync: [0], rmSync: [0], unlinkSync: [0],
  lstatSync: [0], statSync: [0], chmodSync: [0], chownSync: [0], lchownSync: [0], utimesSync: [0], lutimesSync: [0], truncateSync: [0],
  readFileSync: [0], writeFileSync: [0], appendFileSync: [0], readlinkSync: [0], realpathSync: [0],
  renameSync: [0, 1], symlinkSync: [0, 1], linkSync: [0, 1], copyFileSync: [0, 1],
};
const INSTALLED = Symbol.for('quantlean.runtimePaths');
const QUIET_SUCCESS = new Set(['accessSync', 'existsSync', 'openSync', 'readdirSync', 'lstatSync', 'statSync', 'readFileSync', 'readlinkSync', 'realpathSync']);
/**
 * QC_FS_TRACE=<file>: every call through the layer and every failure appended to that file (synchronously, with the
 * unwrapped appendFileSync: the engine runs in a worker thread whose stderr is forwarded asynchronously and can be lost
 * when the worker ends). The Windows diagnostics of the CI probe job.
 */
const TRACE = process.env.QC_FS_TRACE && process.env.QC_FS_TRACE !== '0' ? process.env.QC_FS_TRACE : null;
let traceWrite = null;

/**
 * Everything a host does before Init on Windows: wraps fs and FS.cwd for the runtime and translates the engine config for
 * it (its absolute Windows paths in the POSIX spelling). The config file on disk stays the one JavaScript and lean-cli
 * read; the translated values go to `Init` as a string and are laid over LEAN's `Config` in memory, so a result folder
 * holds one config file. On other platforms the config is passed as is.
 * @param {typeof import('node:fs')} fsModule
 * @param {{ FS?: object }} Module the Emscripten module
 * @param {string} configPath
 * @returns {[string, string]} the arguments of Init: the config path spelled for the runtime and the translated config
 *   (JSON, empty when nothing is translated)
 */
export function prepareRuntimeConfig(fsModule, Module, configPath) {
  // QC_FS_EMULATE_WINDOWS=1 installs the layer on any host, for looking at what the runtime sends (a Windows path then fails
  // on the host, but the trace shows it)
  if (!WINDOWS && process.env.QC_FS_EMULATE_WINDOWS !== '1') return [configPath, ''];
  installRuntimeFs(fsModule, Module?.FS);
  const translated = translateConfig(JSON.parse(fsModule.readFileSync(configPath, 'utf8')));
  return [toRuntimePath(configPath), JSON.stringify(translated)];
}

/**
 * Wraps the sync functions of a Node fs module so that runtime paths reach Windows as Windows paths, and points the
 * Emscripten file system's cwd at the runtime spelling of the process working directory. Returns a function that undoes
 * both. Installing twice on the same module is a no-op.
 * @param {typeof import('node:fs')} fsModule the module the Emscripten glue uses (the real one: `import fs from 'node:fs'`)
 * @param {{ cwd?: () => string }} [FS] the Emscripten FS object (Module.FS); without it only fs is wrapped
 * @param {() => string} [hostCwd] the Windows working directory (process.cwd by default)
 */
export function installRuntimeFs(fsModule, FS, hostCwd = () => process.cwd()) {
  if (fsModule[INSTALLED]) return fsModule[INSTALLED];
  if (TRACE && !traceWrite) {
    // the unwrapped primitives, captured before the wrapping below: Node's appendFileSync goes through the module's own
    // writeFileSync export, so the wrapped one would trace every trace line in turn
    const { openSync, writeSync, closeSync } = fsModule;
    traceWrite = (line) => {
      try { const fd = openSync.call(fsModule, TRACE, 'a'); try { writeSync.call(fsModule, fd, line); } finally { closeSync.call(fsModule, fd); } } catch { /* tracing never fails the run */ }
    };
  }
  const originals = [];
  for (const [name, indexes] of Object.entries(PATH_ARGS)) {
    const original = fsModule[name];
    if (typeof original !== 'function') continue;
    originals.push([name, original]);
    fsModule[name] = function (...args) {
      let translated = false;
      const given = traceWrite && args[indexes[0]] !== TRACE ? String(args[indexes[0]]) : null;
      for (const i of indexes) if (isRuntimePath(args[i])) { args[i] = fromRuntimePath(args[i]); translated = true; }
      let result;
      try {
        result = original.apply(this, args);
      } catch (e) {
        // every failure, with the JS stack (the Emscripten frames say which syscall made the call)
        if (given !== null) traceWrite(`[fs] ${name}(${given} -> ${args[indexes[0]]}${args.length > 1 ? ', ' + args.slice(1).map((a) => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(', ') : ''}) threw ${e.code ?? e.message}\n${String(new Error().stack).split('\n').slice(1, 14).join('\n')}\n`);
        throw e;
      }
      // successes only for the calls that change something: reads happen millions of times in a backtest
      if (given !== null && !QUIET_SUCCESS.has(name)) traceWrite(`[fs] ${name}(${given} -> ${args[indexes[0]]}) ok\n`);
      // a link target or a real path read through a runtime path is reported the way the runtime spells it
      return translated && (name === 'readlinkSync' || name === 'realpathSync') && isWindowsPath(result) ? toRuntimePath(result) : result;
    };
  }
  const originalCwd = FS?.cwd;
  if (FS) FS.cwd = () => toRuntimePath(hostCwd());
  const uninstall = () => {
    for (const [name, original] of originals) fsModule[name] = original;
    if (FS) FS.cwd = originalCwd;
    delete fsModule[INSTALLED];
  };
  fsModule[INSTALLED] = uninstall;
  return uninstall;
}
