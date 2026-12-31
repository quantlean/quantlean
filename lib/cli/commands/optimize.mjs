/**
 * quantlean optimize: lean-cli's `optimize` on the JS port of QuantConnect.Optimizer (lib/optimizer) with a pool of engine
 * workers. Output: PROJECT/optimizations/<timestamp>/ with optimizer-config.json, log.txt (optimizer trace in LEAN's wording,
 * so tooling parsing "ParameterSet: (...) backtestId '...'" keeps working) and one folder per backtest (<id>/<id>.json, log.txt).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBacktest } from '../../engine/backtest.mjs';
import { loadWorkspace, resolveProject, uniqueOutputDir, latestOutputDir, readUserConfig, parseJsonWithComments, projectOutputRoot } from '../workspace.mjs';
import { backtestEngineConfig, mergeParameters } from '../engine-config.mjs';
import { formatStatistics } from './backtest.mjs';
import { prompt } from '../brokerage-modules.mjs';
import { LeanOptimizer, buildOptimizerConfig, loadOptimizerConfig, LAUNCHER_KEYS, Constraint } from '../../optimizer/index.mjs';

const binPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'quantlean.mjs');

export const optimizeCommand = {
  name: 'optimize',
  summary: "Optimize a project's parameters locally using the quantlean engine.",
  description: `Optimize a project's parameters locally using the quantlean engine.

  If PROJECT is a directory, the algorithm in the main.ts file inside it will be executed.
  If PROJECT is a file, the algorithm in the specified file will be executed.

  By default an interactive wizard is shown letting you configure the optimizer.
  If --optimizer-config or --strategy is given the command runs in non-interactive mode.
  In this mode the CLI does not prompt for input.

  The --optimizer-config option can be used to specify the configuration to run the optimizer with.
  When using the option it should point to a file like this (the algorithm-* properties should be omitted):
  https://github.com/QuantConnect/Lean/blob/master/Optimizer.Launcher/config.json

  If --strategy is given the optimizer configuration is read from the given options.
  In this case --strategy, --target, --target-direction and --parameter become required.

  In non-interactive mode the --parameter option can be provided multiple times to configure multiple parameters:
  - --parameter <name> <min value> <max value> <step size>
  - --parameter my-first-parameter 1 10 0.5 --parameter my-second-parameter 20 30 5

  In non-interactive mode the --constraint option can be provided multiple times to configure multiple constraints:
  - --constraint "<statistic> <operator> <value>"
  - --constraint "Sharpe Ratio >= 0.5" --constraint "Drawdown < 0.25"

  If --estimate is given, the optimization will not be executed.
  The runtime estimate for the optimization will be calculated and outputted (from the latest backtest of the project).

  The backtests run in parallel engine workers (--max-concurrent-backtests, default half of the CPUs).`,
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--output'], metavar: 'DIRECTORY', help: 'Directory to store results in (defaults to PROJECT/optimizations/TIMESTAMP)' },
    { flags: ['-d', '--detach'], type: 'boolean', help: 'Run the optimization in a detached process and return immediately' },
    { flags: ['--optimizer-config'], metavar: 'FILE', help: 'The optimizer configuration file that should be used' },
    { flags: ['--strategy'], type: 'choice', choices: ['Grid Search', 'Euler Search'], help: 'The optimization strategy to use' },
    { flags: ['--target'], metavar: 'TEXT', help: 'The target statistic of the optimization' },
    { flags: ['--target-direction'], type: 'choice', choices: ['min', 'max'], help: 'Whether the target must be minimized or maximized' },
    { flags: ['--parameter'], metavar: 'NAME MIN MAX STEP', nargs: 4, multiple: true, help: "The 'parameter min max step' pairs configuring the parameters to optimize" },
    { flags: ['--constraint'], metavar: 'TEXT', multiple: true, help: "The 'statistic operator value' pairs configuring the constraints of the optimization" },
    { flags: ['--estimate'], type: 'boolean', help: 'Estimate optimization runtime without running it' },
    { flags: ['--max-concurrent-backtests'], metavar: 'INTEGER', help: 'Maximum number of concurrent backtests to run' },
    { flags: ['--data-provider-historical'], type: 'choice', choices: ['Local'], default: 'Local', help: 'Update the Lean configuration file to retrieve data from the given historical provider' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging' },
  ],
  async action(ctx) {
    return runOptimize(ctx);
  },
};

export async function runOptimize({ args, options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
  const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
  const project = resolveProject(args.PROJECT, { cwd });
  const userConfig = readUserConfig();
  const outputRoot = projectOutputRoot(project, userConfig);
  const outputDir = uniqueOutputDir(outputRoot, 'optimizations', options.output);

  if (options['optimizer-config'] && options.strategy) throw new Error('--optimizer-config and --strategy are mutually exclusive');
  let maxConcurrent = options['max-concurrent-backtests'] != null ? Number(options['max-concurrent-backtests']) : null;
  if (maxConcurrent != null && !(Number.isInteger(maxConcurrent) && maxConcurrent >= 1)) throw new Error('--max-concurrent-backtests must be an integer >= 1');

  let config;
  if (options['optimizer-config']) {
    config = parseJsonWithComments(fs.readFileSync(path.resolve(cwd, options['optimizer-config']), 'utf8'), options['optimizer-config']);
    for (const key of LAUNCHER_KEYS) delete config[key];
  } else if (options.strategy) {
    for (const name of ['target', 'target-direction']) if (!options[name]) throw new Error(`Missing option '--${name}' (required with --strategy)`);
    if (!options.parameter?.length) throw new Error("Missing option '--parameter' (required with --strategy)");
    config = buildOptimizerConfig({ strategy: options.strategy, target: options.target, targetDirection: options['target-direction'], parameters: options.parameter, constraints: options.constraint ?? [] });
  } else {
    config = await wizard({ project, stdout, interactive: !options.detach && process.stdin.isTTY && process.stdout.isTTY });
  }
  if (maxConcurrent != null) config['maximum-concurrent-backtests'] = maxConcurrent;
  else if (config['maximum-concurrent-backtests']) maxConcurrent = Number(config['maximum-concurrent-backtests']);
  else maxConcurrent = Math.max(1, Math.floor(os.cpus().length / 2));
  config['optimizer-close-automatically'] = true;
  config['results-destination-folder'] = outputDir;

  const { StrategyClass, settings, target, constraints, parameters } = loadOptimizerConfig(config);
  const strategy = new StrategyClass();
  strategy.initialize(target, constraints, parameters, settings);

  if (options.estimate) {
    const total = strategy.getTotalBacktestEstimate();
    const latestRuntime = latestBacktestRuntimeMs(projectOutputRoot(project, userConfig));
    const estimated = (total * latestRuntime) / maxConcurrent;
    stdout.write(`Optimization estimate:\n  Total backtests: ${total}\n  Estimated runtime: ${formatDuration(estimated)}${latestRuntime ? '' : ' (run a backtest of the project first for a time estimate)'}\n`);
    return 0;
  }

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'optimizer-config.json'), JSON.stringify(config, null, 4) + '\n');

  if (options.detach) {
    const argv = [binPath, 'optimize', project.dir, '--output', outputDir, '--optimizer-config', path.join(outputDir, 'optimizer-config.json')];
    if (options['lean-config']) argv.push('--lean-config', options['lean-config']);
    if (options.verbose) argv.push('--verbose');
    const out = fs.openSync(path.join(outputDir, 'detached.log'), 'a');
    const child = spawn(process.execPath, argv, { cwd, env, detached: true, stdio: ['ignore', out, out] });
    child.unref();
    fs.writeFileSync(path.join(outputDir, 'pid'), String(child.pid));
    stdout.write(`Successfully started optimization for '${project.name}' in a detached process (pid ${child.pid})\n`);
    stdout.write(`The output will be stored in '${outputDir}'\n`);
    stdout.write(`You can use "quantlean logs --optimization --project ${JSON.stringify(project.name)}" to follow the logs\n`);
    return 0;
  }

  const logStream = fs.createWriteStream(path.join(outputDir, 'log.txt'), { flags: 'a' });
  const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
  const log = (level, message) => {
    const line = `${stamp()} ${level}:: ${message}`;
    logStream.write(line + '\n');
    if (options.verbose || level === 'Error' || /LeanOptimizer\.(Start|TriggerOnEndEvent)|SendUpdate/.test(message)) (level === 'Error' ? stderr : stdout).write(line + '\n');
  };
  stdout.write(`Running optimization of '${project.name}' (${strategy.getTotalBacktestEstimate()} backtests for the first round, ${maxConcurrent} at a time) with the quantlean engine\n`);

  const optimizer = new LeanOptimizer({
    strategy, target, constraints, maximumConcurrentBacktests: maxConcurrent, log,
    runBacktest: async (parameterSet, backtestId, signal) => {
      const backtestDir = path.join(outputDir, backtestId);
      fs.mkdirSync(backtestDir, { recursive: true });
      const parametersForRun = mergeParameters(project.config.parameters, Object.entries(parameterSet.value));
      const engineConfig = backtestEngineConfig({ workspace, project, outputDir: backtestDir, parameters: parametersForRun, backtestName: `OptimizationBacktest ${parameterSet.id}`, extra: { 'algorithm-id': backtestId } });
      const backtestLog = fs.createWriteStream(path.join(backtestDir, 'log.txt'), { flags: 'a' });
      try {
        const { summary, result } = await runBacktest({
          config: engineConfig, runtimeDir: userConfig['engine-runtime'], signal,
          algorithm: { entry: project.entry, className: project.config['algorithm-type-name'], projectDir: project.dir, workspaceDir: workspace.dir },
          onLog: (level, message) => backtestLog.write(`${stamp()} ${level}:: ${message}\n`),
          onPacket: (type, packet) => {
            if ((type === 'Debug' || type === 'SystemDebug' || type === 'HandledError' || type === 'RuntimeError') && packet?.Message) backtestLog.write(`${type === 'Debug' ? '' : `${type}: `}${packet.Message}\n`);
          },
        });
        if (summary.hasRuntimeError || summary.status === 'RuntimeError') {
          log('Error', `backtest '${backtestId}' (${parameterSet}) ended with a runtime error, see ${path.join(backtestDir, 'log.txt')}`);
          return null;
        }
        return result;
      } finally {
        backtestLog.end();
      }
    },
  });

  const onSignal = (signal) => { stderr.write(`\n${signal}: aborting the optimization...\n`); optimizer.abort(); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  let solution;
  try {
    solution = await optimizer.start();
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    logStream.end();
  }
  if (optimizer.status === 'Aborted') {
    stderr.write(`The optimization was aborted, the output is stored in '${outputDir}'\n`);
    return 130;
  }
  const stats = optimizer.getRuntimeStatistics();
  stdout.write(`Backtests: ${stats.Completed} completed, ${stats.Failed} failed in ${stats['Total Runtime']}\n`);
  if (!solution) {
    stderr.write(`No backtest met the constraints${optimizer.completed === 0 ? ' (every backtest failed)' : ''}, the output is stored in '${outputDir}'\n`);
    return 1;
  }
  stdout.write(`Optimal parameters: ${Object.keys(solution.parameterSet.value).sort().map((k) => `${k}: ${solution.parameterSet.value[k]}`).join(', ')}\n`);
  stdout.write('Optimal backtest results:\n');
  stdout.write(formatStatistics(solution.result?.statistics ?? {}));
  stdout.write(resultsTable(optimizer, target, constraints));
  stdout.write(`Successfully optimized '${project.name}' and stored the output in '${outputDir}'\n`);
  return 0;
}

/** every backtest with its parameters, the target value and whether the constraints were met */
function resultsTable(optimizer, target, constraints) {
  const names = [...new Set(optimizer.results.flatMap((r) => Object.keys(r.parameterSet.value)))].sort();
  const rows = optimizer.results.map((r) => {
    const value = r.result ? pick(r.result, target.target) : null;
    const met = r.result ? constraints.every((c) => c.isMet(r.result)) : false;
    return [String(r.parameterSet.id), ...names.map((n) => r.parameterSet.value[n] ?? ''), value ?? (r.result ? '' : 'failed'), constraints.length ? (met ? 'yes' : 'no') : '', r.backtestId === optimizer.strategy.solution?.backtestId ? '*' : ''];
  }).sort((a, b) => Number(a[0]) - Number(b[0]));
  const header = ['#', ...names, target.target, ...(constraints.length ? ['constraints'] : []), ''];
  if (!constraints.length) for (const row of rows) row.splice(row.length - 2, 1);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd();
  return ['', line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line), ''].join('\n') + '\n';
}

function pick(result, target) {
  const path = target.split('.');
  let node = result;
  for (const key of path) {
    if (node == null || typeof node !== 'object') return null;
    const found = Object.keys(node).find((k) => k.toLowerCase() === key.toLowerCase());
    if (found === undefined) return null;
    node = node[found];
  }
  return typeof node === 'object' ? null : String(node);
}

/** lean-cli _get_latest_backtest_runtime: span between the first and the last timestamped line of the latest backtest log (`projectDir` is where the project's runs live, see projectOutputRoot) */
export function latestBacktestRuntimeMs(projectDir) {
  const dir = latestOutputDir(projectDir, 'backtests');
  if (!dir || !fs.existsSync(path.join(dir, 'log.txt'))) return 0;
  const stamps = fs.readFileSync(path.join(dir, 'log.txt'), 'utf8').split('\n').map((l) => l.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) /)?.[1]).filter(Boolean);
  if (stamps.length < 2) return 0;
  return Math.max(0, Date.parse(stamps[stamps.length - 1].replace(' ', 'T') + 'Z') - Date.parse(stamps[0].replace(' ', 'T') + 'Z'));
}

function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

/** lean-cli's interactive configuration (strategy, target, parameters from config.json, constraints) */
async function wizard({ project, stdout, interactive }) {
  const projectParameters = Object.entries(project.config.parameters ?? {});
  if (!projectParameters.length) throw new Error('The given project has no parameters to optimize (add them to config.json "parameters" or pass --strategy/--optimizer-config)');
  if (!interactive) throw new Error('Not a terminal: pass --optimizer-config FILE or --strategy with --target, --target-direction and --parameter');
  const ask = async (question, fallback) => (await prompt(`${question}${fallback !== undefined ? ` [${fallback}]` : ''}: `, { stdout })).trim() || (fallback !== undefined ? String(fallback) : '');
  stdout.write('Select the optimization strategy to use:\n1) Grid Search\n2) Euler Search\n');
  const strategyChoice = await ask('Enter an option', '1');
  const strategy = strategyChoice === '2' || /euler/i.test(strategyChoice) ? 'Euler Search' : 'Grid Search';
  const target = await ask('Select a target', 'Sharpe Ratio');
  const direction = (await ask('Select whether you want to minimize or maximize the target (min/max)', 'max')).toLowerCase();
  const parameters = [];
  stdout.write('Configure the parameters to optimize (leave the step empty to skip a parameter):\n');
  for (const [name, value] of projectParameters) {
    const min = await ask(`${name}: minimum value`, value);
    const max = await ask(`${name}: maximum value`, value);
    const step = await ask(`${name}: step size`, '');
    if (step) parameters.push([name, min, max, step]);
  }
  if (!parameters.length) throw new Error('No parameters were configured to optimize');
  const constraints = [];
  while ((await ask('Do you want to add a constraint? (y/N)', 'N')).toLowerCase().startsWith('y')) {
    const text = await ask('Constraint, e.g. "Drawdown < 0.25"');
    Constraint.parse(text);
    constraints.push(text);
  }
  return buildOptimizerConfig({ strategy, target, targetDirection: direction, parameters, constraints });
}
