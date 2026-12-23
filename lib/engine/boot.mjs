/**
 * Boots the .NET (Mono) wasm runtime that hosts the LEAN engine and returns the exported entry points.
 *
 * One runtime instance per thread: call this once in the main thread or once per worker.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { downloadSync } from './download.mjs';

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
};

/**
 * @param {string} runtimeDir folder containing dotnet.js and the _framework assets (output of dotnet publish)
 * @param {Partial<typeof DEFAULT_HOST>} host functions imported by the C# side ("lean-host" module)
 */
export async function bootRuntime(runtimeDir, host = {}) {
  const dotnetJs = path.join(runtimeDir, '_framework', 'dotnet.js');
  const { dotnet } = await import(pathToFileURL(dotnetJs).href);
  const builder = dotnet.withDiagnosticTracing(false);
  const { setModuleImports, getAssemblyExports, getConfig, runMain } = await builder.create();
  setModuleImports('lean-host', { ...DEFAULT_HOST, ...host });
  const exports = await getAssemblyExports(getConfig().mainAssemblyName);
  return {
    exports: exports.QuantConnect.Node.Bridge.Exports,
    raw: exports,
    runMain,
  };
}
