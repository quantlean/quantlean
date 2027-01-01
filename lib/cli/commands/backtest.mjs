import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBacktest } from '../../engine/backtest.mjs';
import { describeRuntime } from '../../engine/runtime-path.mjs';
import { loadWorkspace, resolveProject, uniqueOutputDir, readUserConfig, projectOutputRoot } from '../workspace.mjs';
import { backtestEngineConfig, mergeParameters } from '../engine-config.mjs';

const binPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'quantlean.mjs');

export const backtestOptions = [
  { flags: ['--output'], metavar: 'DIRECTORY', help: 'Directory to store results in (defaults to PROJECT/backtests/TIMESTAMP)' },
  { flags: ['-d', '--detach'], type: 'boolean', help: 'Run the backtest in a detached process and return immediately' },
  { flags: ['--debug'], type: 'choice', choices: ['inspector'], help: 'Enable a debugging method: the Node inspector on port 9229, waiting for a debugger before the strategy starts' },
  { flags: ['--parameter'], metavar: 'NAME VALUE', nargs: 2, multiple: true, help: 'Override a parameter of the project (can be used multiple times)' },
  { flags: ['--backtest-name'], metavar: 'TEXT', help: 'Backtest name' },
  { flags: ['--data-provider-historical'], type: 'choice', choices: ['Local'], default: 'Local', help: 'Update the Lean configuration file to retrieve data from the given historical provider' },
  { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
  { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging and a step line about once a second (algorithm time, progress, equity, orders) so a long run shows where it is' },
];

export const backtestCommand = {
  name: 'backtest',
  summary: 'Backtest a project locally using the quantlean engine.',
  description: `Backtest a project locally using the quantlean engine.

  PROJECT must be the path to the project directory or the path to the file containing the algorithm.

  By default the official LEAN engine ported to Node (wasm) is used; the data comes from the data folder of lean.json.
  The results (<algorithm>.json, <algorithm>-order-events.json, log.txt, config) are stored in PROJECT/backtests/TIMESTAMP in
  the format of LEAN. With --debug inspector the engine waits for a Node debugger on port 9229 before running the strategy.`,
  args: [{ name: 'PROJECT' }],
  options: backtestOptions,
  async action(ctx) {
    return runBacktestCommand(ctx);
  },
};

export async function runBacktestCommand({ args, options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
  const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
  const project = resolveProject(args.PROJECT, { cwd });
  const userConfig = readUserConfig();
  const outputRoot = projectOutputRoot(project, userConfig);
  const outputDir = uniqueOutputDir(outputRoot, 'backtests', options.output);
  fs.mkdirSync(outputDir, { recursive: true });

  if (options.detach) {
    const argv = [binPath, 'backtest', project.dir, '--output', outputDir];
    if (options['backtest-name']) argv.push('--backtest-name', options['backtest-name']);
    for (const [k, v] of options.parameter ?? []) argv.push('--parameter', k, v);
    if (options['lean-config']) argv.push('--lean-config', options['lean-config']);
    if (options.verbose) argv.push('--verbose');
    const out = fs.openSync(path.join(outputDir, 'detached.log'), 'a');
    const child = spawn(process.execPath, argv, { cwd, env, detached: true, stdio: ['ignore', out, out] });
    child.unref();
    fs.writeFileSync(path.join(outputDir, 'pid'), String(child.pid));
    stdout.write(`Successfully started backtest for '${project.name}' in a detached process (pid ${child.pid})\n`);
    stdout.write(`The output will be stored in '${outputDir}'\n`);
    stdout.write(`You can use "quantlean logs --backtest ${JSON.stringify(project.name)}" to follow the logs\n`);
    return 0;
  }

  const parameters = mergeParameters(project.config.parameters, options.parameter);
  const config = backtestEngineConfig({
    workspace, project, outputDir, parameters,
    backtestName: options['backtest-name'],
    debug: options.debug === 'inspector' || options.verbose,
    stepLog: !!options.verbose,
  });
  const logFile = path.join(outputDir, 'log.txt');
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  const inspector = options.debug === 'inspector';
  if (inspector) stdout.write('Debugging: the engine waits for a Node debugger (inspector) on port 9229, attach from VS Code with the "Debug with quantlean (attach)" configuration\n');
  if (options.verbose) stdout.write(`Debug: engine runtime ${describeRuntime(userConfig['engine-runtime'])}\n`);
  stdout.write(`Running '${project.name}' in the backtesting environment with the quantlean engine\n`);
  const started = Date.now();
  // Ctrl+C / SIGTERM must not leave the engine host behind (a forked host paused on --inspect-brk would hold port 9229)
  const onSignal = (signal) => { logStream.write(`Interrupted by ${signal}\n`); process.exit(130); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  let summary;
  let statistics;
  let runtimeError = null;
  try {
    ({ summary, statistics } = await runBacktest({
      config,
      runtimeDir: userConfig['engine-runtime'],
      algorithm: { entry: project.entry, className: project.config['algorithm-type-name'], projectDir: project.dir, workspaceDir: workspace.dir },
      host: inspector ? 'process' : 'worker',
      execArgv: inspector ? ['--inspect-brk=9229'] : undefined,
      onLog: (level, message) => {
        const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} ${level}:: ${message}`;
        logStream.write(line + '\n');
        // the engine's lines are 'error'/'trace'/'debug' (NodeLogHandler, lower case), the host's own 'Error'/'Trace' (the loader's
        // warnings, the brokerage's log(), the transport, the kill switch). An error of either reaches stderr without --verbose
        // (#54: the exact comparison let none through, and the loader's shadowed-field warning stayed in log.txt); the host's
        // 'Trace' is always printed (docs/09: the selection of its lines is done by config, not by an output filter; #54 had
        // hidden them behind --verbose, and the brokerage's "connected to ..." left the console); the engine's trace and debug
        // only with --verbose
        const isError = /^error$/i.test(level);
        if (isError) stderr.write(line + '\n');
        else if (options.verbose || level === 'Trace') stdout.write(line + '\n');
      },
      onPacket: (type, packet) => {
        // LEAN packets serialize with PascalCase properties (Debug/SystemDebug/HandledError/RuntimeError carry Message)
        if ((type === 'Debug' || type === 'SystemDebug') && packet?.Message) { stdout.write(`${packet.Message}\n`); logStream.write(`${packet.Message}\n`); }
        else if (type === 'HandledError' || type === 'RuntimeError') {
          const message = packet?.Message ?? JSON.stringify(packet);
          if (type === 'RuntimeError') runtimeError = message;
          stderr.write(`${type}: ${message}\n`);
          logStream.write(`${type}: ${message}\n`);
        }
      },
    }));
  } catch (e) {
    logStream.write(`Error: ${e?.message ?? e}\n`);
    throw e;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    logStream.end();
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (summary.hasRuntimeError || summary.status === 'RuntimeError') {
    stderr.write(`The backtest ended with a runtime error${runtimeError ? `: ${runtimeError}` : ''}\n`);
    stderr.write(`The results are stored in '${outputDir}' (see log.txt)\n`);
    return 1;
  }
  stdout.write(formatStatistics(statistics ?? {}));
  stdout.write(`\nSuccessfully ran '${project.name}' in the backtesting environment in ${seconds}s and stored the output in '${outputDir}'\n`);
  return 0;
}

export function formatStatistics(statistics) {
  const entries = Object.entries(statistics);
  if (!entries.length) return '';
  const width = Math.max(...entries.map(([k]) => k.length));
  const lines = ['STATISTICS::'];
  for (const [k, v] of entries) lines.push(`STATISTICS:: ${k.padEnd(width)} ${v}`);
  return lines.join('\n') + '\n';
}
