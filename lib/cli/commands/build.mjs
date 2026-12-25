/**
 * quantlean build: publishes the engine (lean/Lean.Node → browser-wasm AppBundle) with the local .NET SDK, copies it into a
 * runtime folder with the XML docs and regenerates api-manifest.json / types/globals.d.ts (ApiGen). The result is used
 * through `quantlean config set engine-runtime DIR` (done automatically for a custom --output).
 * The default is the AOT runtime (the hot assemblies compiled to wasm by the Mono LLVM AOT compiler, the rest interpreted);
 * --interpreter builds the pure interpreter in a fraction of the time for development.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { packageRoot } from '../../engine/runtime-path.mjs';
import { readUserConfig, writeUserConfig } from '../workspace.mjs';

export const buildCommand = {
  name: 'build',
  summary: 'Build the quantlean engine runtime (wasm) from the LEAN fork with the local .NET SDK.',
  description: `Build the quantlean engine runtime (wasm) from the LEAN fork with the local .NET SDK.

  Runs "dotnet publish -c Release" of lean/Lean.Node (the LEAN fork at lean/upstream with the quantlean patches applied)
  with AOT compilation of the hot assemblies (--interpreter for the pure Mono interpreter, a much faster build),
  copies the published AppBundle (dotnet.js, the wasm and the assemblies) and the XML documentation into the runtime folder
  and regenerates api-manifest.json and types/globals.d.ts from the published API (ApiGen).

  Requirements: the .NET 10 SDK with the wasm-tools workload (https://dotnet.microsoft.com/download), found through
  QUANTLEAN_DOTNET, DOTNET_ROOT, PATH or the usual install folders. The sources are the ones of this installation
  (a git checkout of quantlean/quantlean); --source points to another checkout.

  The default output is <package>/runtime, which the CLI uses automatically; for another --output the folder is stored
  with "quantlean config set engine-runtime DIR".`,
  options: [
    { flags: ['--output'], metavar: 'DIRECTORY', help: 'Where to put the runtime (defaults to <package>/runtime)' },
    { flags: ['--source'], metavar: 'DIRECTORY', help: 'The quantlean checkout holding lean/Lean.Node and lean/upstream (defaults to this installation)' },
    { flags: ['--configuration'], type: 'choice', choices: ['Release', 'Debug'], default: 'Release', help: 'The build configuration (defaults to Release)' },
    { flags: ['--interpreter'], type: 'boolean', help: 'Build the Mono interpreter runtime instead of the AOT one: a 2-minute publish instead of 7-8 minutes and a 3 MB dotnet.native.wasm instead of 49 MB, but backtests run 2-4 times slower (for development)' },
    { flags: ['--skip-publish'], type: 'boolean', help: 'Reuse the existing publish output instead of running dotnet publish' },
    { flags: ['--skip-api'], type: 'boolean', help: 'Do not regenerate api-manifest.json and types/globals.d.ts' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging' },
  ],
  async action({ options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
    const source = path.resolve(cwd, options.source ?? packageRoot);
    const projectDir = path.join(source, 'lean', 'Lean.Node');
    if (!fs.existsSync(path.join(projectDir, 'Lean.Node.csproj'))) throw new Error(`${projectDir} has no Lean.Node.csproj: "quantlean build" needs the sources of the engine (a checkout of https://github.com/quantlean/quantlean, see --source)`);
    if (!fs.existsSync(path.join(source, 'lean', 'upstream', 'Common', 'QuantConnect.csproj'))) throw new Error(`${path.join(source, 'lean', 'upstream')} has no LEAN sources: run "node scripts/apply-patches.mjs" in the checkout first (clones LEAN and applies lean/patches)`);
    const output = path.resolve(cwd, options.output ?? path.join(packageRoot, 'runtime'));
    const publishDir = path.join(projectDir, 'bin', options.configuration, 'net10.0', 'browser-wasm');
    const appBundle = path.join(publishDir, 'AppBundle');

    if (!options['skip-publish']) {
      const dotnet = findDotnet(env);
      if (!dotnet) throw new Error('The .NET SDK was not found (looked at QUANTLEAN_DOTNET, DOTNET_ROOT, PATH, ~/.dotnet, /usr/share/dotnet, /usr/lib/dotnet, /opt/dotnet). Install the .NET 10 SDK and the wasm-tools workload: https://dotnet.microsoft.com/download');
      const mode = options.interpreter ? 'interpreter' : 'aot';
      stdout.write(`Publishing ${path.relative(cwd, projectDir) || projectDir} (${options.configuration}, browser-wasm, ${mode}) with ${dotnet}...\n`);
      const started = Date.now();
      // RunAOTCompilation selects the mode; the csproj keeps the LEAN assemblies untrimmed and AOT-compiles only the hot set (see docs/12)
      const r = spawnSync(dotnet, ['publish', '-c', options.configuration, '-nologo', `-p:RunAOTCompilation=${options.interpreter ? 'false' : 'true'}`, ...(options.verbose ? [] : ['-v', 'q'])], { cwd: projectDir, stdio: 'inherit', env: { ...env, DOTNET_CLI_TELEMETRY_OPTEOUT: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } });
      if (r.status !== 0) throw new Error(`dotnet publish failed with exit code ${r.status}`);
      const seconds = Math.round((Date.now() - started) / 1000);
      stdout.write(`Published in ${seconds}s\n`);
      // build.json travels with the bundle: the CLI shows the mode under --verbose and tests/dist checks it
      fs.writeFileSync(path.join(appBundle, 'build.json'), JSON.stringify({ mode, configuration: options.configuration, publishSeconds: seconds, builtAt: new Date().toISOString() }, null, 2) + '\n');
    }
    if (!fs.existsSync(path.join(appBundle, '_framework', 'dotnet.js'))) throw new Error(`${appBundle} has no _framework/dotnet.js: the publish output is missing${options['skip-publish'] ? ' (run without --skip-publish)' : ''}`);

    stdout.write(`Copying the runtime to ${output}...\n`);
    if (path.resolve(appBundle) !== output) {
      fs.rmSync(output, { recursive: true, force: true });
      fs.mkdirSync(output, { recursive: true });
      fs.cpSync(appBundle, output, { recursive: true });
      const docs = path.join(output, 'docs');
      fs.mkdirSync(docs, { recursive: true });
      for (const name of fs.readdirSync(publishDir)) if (name.endsWith('.xml')) fs.copyFileSync(path.join(publishDir, name), path.join(docs, name));
    }

    if (!options['skip-api']) {
      stdout.write('Generating api-manifest.json and types/globals.d.ts (ApiGen)...\n');
      const r = spawnSync(process.execPath, [path.join(source, 'scripts', 'gen-api.mjs'), '--runtime', output, '--out', source], { stdio: 'inherit', env });
      if (r.status !== 0) throw new Error(`ApiGen failed with exit code ${r.status}`);
    }

    if (output !== path.join(packageRoot, 'runtime')) {
      const config = readUserConfig();
      config['engine-runtime'] = output;
      writeUserConfig(config);
      stdout.write(`Stored the runtime location: quantlean config set engine-runtime ${output}\n`);
    }
    stdout.write(`Successfully built the engine runtime in '${output}'\n`);
    return 0;
  },
};

/** the dotnet executable: QUANTLEAN_DOTNET, DOTNET_ROOT, PATH, common install folders */
export function findDotnet(env = process.env) {
  const exe = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
  if (env.QUANTLEAN_DOTNET) return fs.existsSync(env.QUANTLEAN_DOTNET) ? env.QUANTLEAN_DOTNET : null;
  const candidates = [];
  if (env.DOTNET_ROOT) candidates.push(path.join(env.DOTNET_ROOT, exe));
  for (const dir of (env.PATH ?? '').split(path.delimiter)) if (dir) candidates.push(path.join(dir, exe));
  candidates.push(path.join(os.homedir(), '.dotnet', exe), `/usr/share/dotnet/${exe}`, `/usr/lib/dotnet/${exe}`, `/opt/dotnet/${exe}`, `/usr/local/share/dotnet/${exe}`);
  if (process.platform === 'win32') candidates.push(path.join(env.ProgramFiles ?? 'C:\\Program Files', 'dotnet', exe));
  return candidates.find((c) => { try { return fs.statSync(c).isFile(); } catch { return false; } }) ?? null;
}
