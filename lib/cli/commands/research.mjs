/**
 * quantlean research: a Node REPL (or a script run) with the LEAN API as globals and `qb`, a QuantBook, on the wasm engine
 * booted in this process. lean-cli starts Jupyter Lab in Docker; here the notebook is the terminal (`--script` runs the
 * project's research.ts instead).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import repl from 'node:repl';
import vm from 'node:vm';
import { loadWorkspace, resolveProject, readUserConfig } from '../workspace.mjs';
import { backtestEngineConfig } from '../engine-config.mjs';
import { resolveRuntimeDir } from '../../engine/runtime-path.mjs';
import { bootRuntime } from '../../engine/boot.mjs';
import { useEngineClock } from '../../engine/clock.mjs';
import { prepareRuntimeConfig } from '../../engine/host-paths.mjs';
import { installGlobals } from '../../bridge/globals.mjs';
import { ClientLoader } from '../../loader/client-loader.mjs';
import { overrideModule } from '../../loader/override-module.mjs';
import { applyWorkspaceConfigs, loadDotEnv } from '../../loader/project-env.mjs';
import { transpile } from '../../loader/transpile.mjs';
import { LIVE_ALIASES } from '../../live/exports.mjs';

export const researchCommand = {
  name: 'research',
  summary: 'Run a research environment (Node REPL with the LEAN API and a QuantBook) for a project.',
  description: `Run a research environment for a project.

  Boots the LEAN engine in this process and opens a Node REPL where every LEAN type is a global and \`qb\` is a QuantBook:

    quantlean> const spy = qb.addEquity('SPY').symbol
    quantlean> for (const bar of qb.history(spy, 10, Resolution.Daily)) console.log(bar.endTime, bar.close)

  TypeScript is accepted line by line (Babel), \`require\`/\`import\` resolve from the project like in a strategy.
  With --script the project's research.ts (or --file FILE) is executed instead of the REPL; a default export that is a
  function is called (and awaited) with the QuantBook.

  Jupyter Lab, --port and --no-open of lean-cli do not apply: there is no notebook server.`,
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--script'], type: 'boolean', help: "Run the project's research.ts (or --file) instead of opening the REPL" },
    { flags: ['--file'], metavar: 'FILE', help: 'The script to run with --script (defaults to research.ts of the project)' },
    { flags: ['--port'], metavar: 'INTEGER', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--no-open'], type: 'boolean', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['-d', '--detach'], type: 'boolean', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--data-provider-historical'], metavar: 'TEXT', hidden: true, help: 'Accepted for lean-cli compatibility and ignored (local data only)' },
    { flags: ['--image'], metavar: 'TEXT', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--update'], type: 'boolean', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging (engine trace output)' },
  ],
  async action({ args, options, stdout, stderr, cwd = process.cwd(), stdin = process.stdin }) {
    for (const ignored of ['port', 'no-open', 'detach', 'data-provider-historical', 'image', 'update']) {
      if (options[ignored]) stderr.write(`Warning: --${ignored} is ignored: quantlean research is a Node REPL, not Jupyter Lab\n`);
    }
    const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
    const project = resolveProject(args.PROJECT, { cwd });
    const scriptFile = options.script ? path.resolve(project.dir, options.file ?? 'research.ts') : null;
    if (scriptFile && !fs.existsSync(scriptFile)) throw new Error(`${scriptFile} does not exist`);
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-research-'));
    // QuantBook builds the system handlers from the configuration (the backtest runtime constructs them in code)
    const systemHandlers = {
      'messaging-handler': 'QuantConnect.Node.Providers.NodeMessagingHandler',
      'job-queue-handler': 'QuantConnect.Node.Providers.NodeJobQueue',
      'api-handler': 'QuantConnect.Node.Providers.NodeApi',
      'lean-manager-type': 'QuantConnect.Node.Providers.NodeLeanManager',
    };
    const config = backtestEngineConfig({ workspace, project, outputDir, parameters: project.config.parameters ?? {}, debug: !!options.verbose, extra: systemHandlers });
    const configPath = path.join(outputDir, 'config');
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const runtimeDir = resolveRuntimeDir(readUserConfig()['engine-runtime']);
    useEngineClock(); // the engine runs on UTC here too (ADR-31): qb.history(...) dates and this.time read the same on every machine
    const { exports, bridge, Module } = await bootRuntime(runtimeDir, {
      log: (level, message) => {
        if (level === 'error') stderr.write(`${message}\n`);
        else if (options.verbose) stderr.write(`${level}: ${message}\n`);
      },
      onPacket() {},
    });
    exports.Init(...prepareRuntimeConfig(fs, Module, configPath));
    const { Lean } = installGlobals(bridge);
    overrideModule('quantlean', Lean);
    loadDotEnv({ workspaceDir: workspace.dir, projectDir: project.dir });
    const loader = new ClientLoader({ projectDir: project.dir, workspaceDir: workspace.dir, library: Lean, aliases: { ...LIVE_ALIASES } });
    await applyWorkspaceConfigs(loader);
    if (typeof globalThis.QuantBook !== 'function') throw new Error('The engine runtime has no QuantBook: rebuild it (quantlean build) from sources that compile Research/QuantBook.cs');
    const qb = new globalThis.QuantBook();
    globalThis.qb = qb;
    globalThis.loader = loader;

    // from here on the wasm runtime keeps timers alive, so the process ends explicitly, on success and on failure alike
    let exitCode = 0;
    try {
      if (scriptFile) {
        const moduleExports = loader.load(scriptFile);
        const main = typeof moduleExports === 'function' ? moduleExports : typeof moduleExports?.default === 'function' ? moduleExports.default : null;
        if (main) await main(qb);
      } else {
        await runRepl({ loader, project, stdout, stdin });
      }
    } catch (e) {
      stderr.write(`${String(e?.stack ?? e?.message ?? e).replace(/^(?!Error)/, "Error: ")}\n`);
      exitCode = 1;
    } finally {
      fs.rmSync(outputDir, { recursive: true, force: true });
    }
    await new Promise((resolve) => stdout.write('', resolve));
    await new Promise((resolve) => stderr.write('', resolve));
    process.exit(exitCode);
  },
};

function runRepl({ loader, project, stdout, stdin }) {
  const replFile = path.join(project.dir, '__repl__.ts');
  globalThis.require = loader.requireFrom(replFile);
  globalThis.module = { exports: {} };
  globalThis.exports = globalThis.module.exports;
  globalThis.__filename = replFile;
  globalThis.__dirname = project.dir;
  const server = repl.start({
    prompt: 'quantlean> ',
    input: stdin,
    output: stdout,
    terminal: !!stdout.isTTY,
    useGlobal: true,
    ignoreUndefined: true,
    eval: (cmd, context, filename, callback) => {
      const source = cmd.trim();
      if (!source) return callback(null);
      let code;
      try {
        code = transpile(source, replFile).replace(/^"use strict";\n?/, '');
      } catch (e) {
        // an unfinished statement (open brace, unterminated string) → ask for more input
        if (/Unexpected token|Unterminated|Unexpected end|expected/i.test(e.message)) return callback(new repl.Recoverable(e));
        return callback(e);
      }
      try {
        const hasAwait = /\bawait\b/.test(source);
        const script = hasAwait ? `(async () => { ${code}\n})()` : code;
        const result = vm.runInThisContext(script, { filename: replFile, displayErrors: false });
        if (result && typeof result.then === 'function') result.then((v) => callback(null, v), (e) => callback(e));
        else callback(null, result);
      } catch (e) {
        callback(e);
      }
    },
    writer: (value) => {
      if (value && typeof value === 'object' && typeof value.toString === 'function' && value.toString !== Object.prototype.toString && !Array.isArray(value)) {
        try { const s = value.toString(); if (s && s !== '[object Object]') return s; } catch {}
      }
      return repl.writer(value);
    },
  });
  server.defineCommand('qb', { help: 'Create a fresh QuantBook as `qb`', action() { globalThis.qb = new globalThis.QuantBook(); this.displayPrompt(); } });
  return new Promise((resolve) => server.on('exit', resolve));
}
