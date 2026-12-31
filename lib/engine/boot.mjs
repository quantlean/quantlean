/**
 * Boots the .NET (Mono) wasm runtime that hosts the LEAN engine and returns the exported entry points plus the JS↔C# bridge.
 *
 * One runtime instance per thread: call this once in the main thread or once per worker.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { downloadSync } from './download.mjs';
import { httpRequestForHost } from './sync-http.mjs';
import { createBridge } from '../bridge/index.mjs';

const DEFAULT_HOST = {
  log(level, message) {
    const line = `${level.toUpperCase()}:: ${message}`;
    if (level === 'error') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  },
  onPacket() {},
  /** synchronous HTTP GET (see download.mjs); returns Uint8Array */
  download(url, headersJson, userName, password) {
    return downloadSync(url, headersJson, userName, password, { log: (level, message) => this.log(level, message) });
  },
  /** synchronous HTTP request of any method for NodeHttpHandler (see sync-http.mjs); JSON in, JSON out */
  httpRequest(method, url, headersJson, body) {
    return httpRequestForHost(method, url, headersJson, body);
  },
};

/**
 * @param {string} runtimeDir folder containing dotnet.js and the _framework assets (output of dotnet publish)
 * @param {Partial<typeof DEFAULT_HOST>} host functions imported by the C# side ("lean-host" module)
 */
export async function bootRuntime(runtimeDir, host = {}) {
  const dotnetJs = path.join(runtimeDir, '_framework', 'dotnet.js');
  const { dotnet } = await import(pathToFileURL(dotnetJs).href);
  let builder = dotnet.withDiagnosticTracing(false);
  // Mono runtime logging for diagnosing the engine itself (e.g. MONO_LOG_LEVEL=debug MONO_LOG_MASK=aot prints every AOT lookup,
  // the lines before a runtime assertion name the method or wrapper it could not find); off unless the variables are set
  for (const name of ['MONO_LOG_LEVEL', 'MONO_LOG_MASK']) if (process.env[name]) builder = builder.withEnvironmentVariable(name, process.env[name]);
  const { setModuleImports, getAssemblyExports, getConfig, runMain, Module } = await builder.create();
  let bridge = null; // assigned after the exports are available; the host functions below are only called from managed code later
  setModuleImports('lean-host', {
    ...DEFAULT_HOST,
    ...host,
    invokeCallback: (fn, args) => bridge.host.invokeCallback(fn, args),
    invokeMember: (target, name, args) => bridge.host.invokeMember(target, name, args),
    hasMember: (target, name) => bridge.host.hasMember(target, name),
    memberArity: (target, name) => bridge.host.memberArity(target, name),
    getMember: (target, name) => bridge.host.getMember(target, name),
    setMember: (target, name, value) => bridge.host.setMember(target, name, value),
    createInstance: (classId, handle) => bridge.host.createInstance(classId, handle),
    duckClass: (target) => bridge.host.duckClass(target),
    duckEntries: (target) => bridge.host.duckEntries(target),
  });
  const exports = await getAssemblyExports(getConfig().mainAssemblyName);
  const interop = exports.QuantConnect.Node.Bridge.Interop;
  bridge = createBridge(interop);
  return {
    exports: exports.QuantConnect.Node.Bridge.Exports,
    interop,
    bridge,
    raw: exports,
    runMain,
    /** the Emscripten module (Module.FS is its file system; see host-paths.mjs) */
    Module,
  };
}
