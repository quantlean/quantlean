/**
 * `quantlean live` (lean-cli shape): deploy a strategy with the step based live engine (PaperBrokerage execution, a JavaScript
 * data provider for the data), and send commands to a running deployment through command files in its output folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runEngineJob } from '../../engine/backtest.mjs';
import { describeRuntime } from '../../engine/runtime-path.mjs';
import { loadWorkspace, resolveProject, uniqueOutputDir, readUserConfig, projectOutputRoot } from '../workspace.mjs';
import { liveEngineConfig, mergeParameters, LIVE_BROKERAGES } from '../engine-config.mjs';
import { formatStatistics } from './backtest.mjs';
import { resolveBrokerage, brokerageOptionFlags, resolveBrokerageSettings, scanLiveDeployArgv } from '../brokerage-modules.mjs';

const binPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'quantlean.mjs');
const BROKERAGE_CHOICES = Object.keys(LIVE_BROKERAGES).filter((k) => k !== 'PaperBrokerage');
const SETTINGS_ENV = 'QUANTLEAN_BROKERAGE_SETTINGS'; // resolved brokerage settings handed to the detached process (not on its command line)
const SECURITY_TYPES = ['Equity', 'Forex', 'Cfd', 'Future', 'Option', 'Crypto', 'Index', 'IndexOption', 'FutureOption', 'CryptoFuture'];
const COMMAND_TIMEOUT_MS = 60_000;
/** the deploy process touches its `pid` file this often (its main thread is never parked, the engine runs in a worker) */
export const PID_REFRESH_MS = 5_000;
/** a `pid` file older than this names a process that is not a deployment any more (a pid reused after a crash, round 106) */
export const PID_STALE_MS = 120_000;
/** the grace the CLI gives a deployment to stop after a SIGINT before it aborts the engine */
const STOP_GRACE_MS = 30_000;

const commonOptions = [
  { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
  { flags: ['--verbose'], type: 'boolean', help: 'Enable debug logging and a step line about once a second (steps taken, engine time, data points, pending commands) so a stalled deployment is visible' },
];

export const liveDeployCommand = {
  name: 'deploy',
  summary: 'Start live trading a project locally using the quantlean engine.',
  description: `Start live trading a project locally using the quantlean engine.

  PROJECT must be the path to the project directory or the path to the file containing the algorithm.

  --brokerage is "Paper Trading" (LEAN's paper brokerage) or a JavaScript brokerage: its brokerageName, or a module
  (modules/NAME.brokerage.ts in the project or the workspace, or a path). The settings a brokerage declares (static options)
  become flags of this command (flag → env → lean.json → prompt). The market data comes from the brokerage, or from a data
  provider module given with --data-provider-live (a path, or NAME for modules/NAME.data.ts); the paper brokerage needs one.
  --testnet sends the orders to the sandbox of a brokerage that supports it (static testnet = true), never to its live venue.
  See docs/09-live.md and docs/10-brokerage.md. The output (log.txt, config, the LEAN result files, command/result files)
  is stored in PROJECT/live/TIMESTAMP.`,
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--environment'], metavar: 'ENVIRONMENT', default: 'live-paper', help: 'The environment of lean.json to use (defaults to live-paper)' },
    { flags: ['--output'], metavar: 'DIRECTORY', help: 'Directory to store results in (defaults to PROJECT/live/TIMESTAMP)' },
    { flags: ['-d', '--detach'], type: 'boolean', help: 'Run the live deployment in a detached process and return immediately' },
    { flags: ['--brokerage'], metavar: 'BROKERAGE', default: 'Paper Trading', help: `The brokerage to use: ${BROKERAGE_CHOICES.join(', ')}, or a JavaScript brokerage (name or module)` },
    { flags: ['--data-provider-live'], metavar: 'MODULE', help: 'The live data provider module: a path or NAME for modules/NAME.data.ts of the project/workspace (optional when the brokerage provides data)' },
    { flags: ['--data-provider-historical'], type: 'choice', choices: ['Local'], default: 'Local', help: 'Update the Lean configuration file to retrieve data from the given historical provider' },
    { flags: ['--live-cash-balance'], metavar: 'TEXT', help: 'A comma-separated list of currency:amount pairs of initial cash balance, e.g. USD:100000' },
    { flags: ['--live-holdings'], metavar: 'TEXT', help: 'A comma-separated list of symbol:quantity:average_price of initial portfolio holdings, e.g. SPY:10:300' },
    { flags: ['--parameter'], metavar: 'NAME VALUE', nargs: 2, multiple: true, help: 'Override a parameter of the project (can be used multiple times)' },
    { flags: ['--testnet'], type: 'boolean', tristate: true, help: 'Trade on the testnet (sandbox) of the brokerage instead of its live venue: only brokerages declaring `static testnet = true` (also <SLUG>_TESTNET=true or "<slug>-testnet": true in lean.json; --no-testnet overrides them)' },
    ...commonOptions,
  ],
  action: (ctx) => runLiveDeploy(ctx),
};

/**
 * Adds the flags of the brokerage named on the command line to `live deploy` before parsing (its `static options`).
 * Called by the CLI entry point with the raw argv; errors are left to the deploy action.
 */
export function extendLiveDeployOptions(argv, { cwd = process.cwd() } = {}) {
  const booleanFlags = liveDeployCommand.options.filter((o) => o.type === 'boolean' && !o.brokerageOption).flatMap((o) => o.flags);
  const scan = scanLiveDeployArgv(argv, { booleanFlags });
  if (!scan?.brokerage || !scan.projects.length) return;
  try {
    const workspace = loadWorkspace({ cwd, leanConfig: scan.leanConfig });
    // the first candidate that is a project: the value of a brokerage option (`--api-key KEY`) is not one, the token after a
    // boolean of the brokerage (`--sandbox PROJECT`) is (the parser proper sorts them out once the flags are known)
    let project = null;
    for (const candidate of scan.projects) {
      try { project = resolveProject(candidate, { cwd }); break; } catch { /* not a project */ }
    }
    if (!project) return;
    const resolved = resolveBrokerage(scan.brokerage, { projectDir: project.dir, workspaceDir: workspace.dir, cwd });
    if (!resolved) return;
    const existing = new Set(liveDeployCommand.options.flatMap((o) => o.flags));
    liveDeployCommand.options = [...liveDeployCommand.options.filter((o) => !o.brokerageOption), ...brokerageOptionFlags(resolved.info).filter((o) => !existing.has(o.flags[0]))];
  } catch {
    // reported by the action
  }
}

export async function runLiveDeploy({ args, options, stdout, stderr, cwd = process.cwd(), env = process.env }) {
  const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
  const project = resolveProject(args.PROJECT, { cwd });
  const userConfig = readUserConfig();
  const outputRoot = projectOutputRoot(project, userConfig);
  const outputDir = uniqueOutputDir(outputRoot, 'live', options.output);
  const dataProvider = options['data-provider-live'];
  const brokerage = resolveBrokerage(options.brokerage, { projectDir: project.dir, workspaceDir: workspace.dir, cwd });
  if (!dataProvider && !brokerage) throw new Error('--data-provider-live is required with the paper brokerage: the module feeding market data to the engine (a path, or NAME for modules/NAME.data.ts)');
  if (!dataProvider && brokerage && brokerage.info.providesData === false) throw new Error(`${brokerage.info.brokerageName} does not provide market data: pass --data-provider-live`);
  let settings = {};
  if (brokerage) {
    const brokerageOptions = Object.fromEntries((brokerage.info.options ?? []).map((o) => [o.name, options[o.name]]).filter(([, v]) => v !== undefined));
    const fromParent = env[SETTINGS_ENV] ? JSON.parse(env[SETTINGS_ENV]) : {};
    settings = await resolveBrokerageSettings(brokerage.info, {
      options: { ...fromParent, ...brokerageOptions }, env, leanConfig: workspace.config, environment: options.environment,
      interactive: !options.detach && process.stdin.isTTY && process.stdout.isTTY && !env[SETTINGS_ENV], stdout,
    });
  }
  const brokerageName = brokerage?.info.brokerageName ?? options.brokerage;
  if (options.testnet === true && !brokerage) throw new Error('--testnet: the paper brokerage has no testnet (it never sends orders to a venue); use a JavaScript brokerage that declares `static testnet = true`');
  if (options.testnet === true && brokerage && !brokerage.info.testnet) throw new Error(`--testnet: ${brokerageName} has no testnet mode (its class does not declare \`static testnet = true\`, see docs/10-brokerage.md)`);
  const testnet = !!brokerage?.info.testnet && settings.testnet === 'true';
  fs.mkdirSync(outputDir, { recursive: true });
  const banner = testnet ? `${brokerageName} runs in TESTNET mode: orders go to the sandbox of the venue, not to live trading` : null;

  if (options.detach) {
    const argv = [binPath, 'live', 'deploy', project.dir, '--output', outputDir, '--environment', options.environment, '--brokerage', options.brokerage];
    if (dataProvider) argv.push('--data-provider-live', dataProvider);
    if (options['live-cash-balance']) argv.push('--live-cash-balance', options['live-cash-balance']);
    if (options['live-holdings']) argv.push('--live-holdings', options['live-holdings']);
    for (const [k, v] of options.parameter ?? []) argv.push('--parameter', k, v);
    if (options['lean-config']) argv.push('--lean-config', options['lean-config']);
    if (options.verbose) argv.push('--verbose');
    if (options.testnet !== undefined) argv.push(options.testnet ? '--testnet' : '--no-testnet');
    const out = fs.openSync(path.join(outputDir, 'detached.log'), 'a');
    const child = spawn(process.execPath, argv, { cwd, env: { ...env, [SETTINGS_ENV]: JSON.stringify(settings) }, detached: true, stdio: ['ignore', out, out] });
    child.unref();
    fs.writeFileSync(path.join(outputDir, 'pid'), String(child.pid));
    if (banner) stdout.write(`${banner}\n`);
    stdout.write(`Successfully started live trading for '${project.name}' in a detached process (pid ${child.pid})\n`);
    stdout.write(`The output will be stored in '${outputDir}'\n`);
    stdout.write(`You can use "quantlean logs --live --project ${JSON.stringify(project.name)}" to follow the logs and "quantlean live stop ${JSON.stringify(project.name)}" to stop\n`);
    return 0;
  }

  const parameters = mergeParameters(project.config.parameters, options.parameter);
  const config = liveEngineConfig({
    workspace, project, outputDir, parameters,
    environment: options.environment,
    brokerage: brokerage ?? options.brokerage,
    liveCashBalance: options['live-cash-balance'],
    liveHoldings: options['live-holdings'],
    debug: !!options.verbose,
    stepLog: !!options.verbose,
    testnet,
  });
  const pidFile = path.join(outputDir, 'pid');
  fs.writeFileSync(pidFile, String(process.pid));
  // the file's age tells `live stop` and the other commands that this process is still the deployment: after a hard death
  // (SIGKILL, out of memory) the file stays, and the system may hand the pid to another process (round 106)
  const pidRefresh = setInterval(() => { try { const now = new Date(); fs.utimesSync(pidFile, now, now); } catch {} }, PID_REFRESH_MS);
  pidRefresh.unref();
  const logStream = fs.createWriteStream(path.join(outputDir, 'log.txt'), { flags: 'a' });
  const writeLog = (line) => logStream.write(line + '\n');
  if (options.verbose) stdout.write(`Debug: engine runtime ${describeRuntime(userConfig['engine-runtime'])}\n`);
  stdout.write(`Running '${project.name}' in the ${options.environment} environment with the quantlean engine (brokerage: ${brokerageName}${testnet ? ' [TESTNET]' : ''}, data: ${dataProvider ?? 'brokerage'})\n`);
  if (banner) { stdout.write(`${banner}\n`); writeLog(banner); }
  stdout.write(`The output is stored in '${outputDir}'\n`);
  const started = Date.now();
  let control = null;
  let stopping = false;
  let abortWatch = null;
  const onSignal = (signal) => {
    writeLog(`Interrupted by ${signal}`);
    if (control && !stopping) {
      stopping = true;
      stdout.write(`\n${signal}: stopping the algorithm...\n`);
      control.stop(signal);
      // an algorithm that does not stop in 30 s: the engine is terminated and the brokerage gets its kill switch, then the
      // process ends; a plain exit would leave the brokerage without its stop or kill switch. Not while the engine is parked
      // in a bounded brokerage or history call (round 105): it hears the stop once the call returns, so the 30 s run from
      // then, under a ceiling of the longest such call (the history timeout) plus the grace
      const graceMs = STOP_GRACE_MS;
      const parkedCeilingMs = Math.max(graceMs, Number(config['live-brokerage-history-timeout']) || 300_000) + graceMs;
      const asked = Date.now();
      let unblockedSince = asked;
      let parkedIn = null;
      abortWatch = setInterval(() => {
        const parked = control.blocked?.() ?? null;
        if (parked && Date.now() - asked < parkedCeilingMs) {
          unblockedSince = Date.now();
          if (parkedIn !== parked.what) {
            parkedIn = parked.what;
            const line = `${signal}: the engine is parked in ${parked.what} since ${new Date(parked.since).toISOString()}; the stop is heard when the call returns (waiting at most ${Math.round(parkedCeilingMs / 1000)} s in all)`;
            stdout.write(`${line}\n`);
            writeLog(line);
          }
          return;
        }
        if (Date.now() - unblockedSince < graceMs) return;
        clearInterval(abortWatch);
        const why = parked ? `the engine stayed parked in ${parked.what} for ${Math.round((Date.now() - asked) / 1000)} s` : 'the algorithm did not stop in 30 s';
        stdout.write(`${signal}: ${why}, terminating the engine\n`);
        writeLog(`${signal}: ${why}, terminating the engine`);
        control.abort?.(`${signal}: ${why}`);
        // the last resort must outlast the kill switch (round 106): 20 s before, while the kill switch is given
        // live-brokerage-kill-switch-timeout (60 s), so a slow exchange or many resting orders saw the process exit in the
        // middle of the cancellations, with no line about it
        const exitMs = abortExitDelayMs(config);
        setTimeout(() => {
          const line = `${signal}: the engine job did not end within ${Math.round(exitMs / 1000)} s of the abort (the kill switch and the engine's termination); the process exits`;
          stdout.write(`${line}\n`);
          writeLog(line);
          process.exit(130);
        }, exitMs).unref();
      }, 1000);
      abortWatch.unref();
    }
    else process.exit(130);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  let result;
  let runtimeError = null;
  try {
    result = await runEngineJob({
      config,
      job: 'live',
      runtimeDir: userConfig['engine-runtime'],
      algorithm: { entry: project.entry, className: project.config['algorithm-type-name'], projectDir: project.dir, workspaceDir: workspace.dir },
      live: { dataProvider, brokerage: brokerage ? { file: brokerage.file, settings } : undefined },
      onStarted: (handle) => { control = handle; },
      onLog: (level, message) => {
        const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} ${level}:: ${message}`;
        writeLog(line);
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
        if ((type === 'Debug' || type === 'SystemDebug') && packet?.Message) { stdout.write(`${packet.Message}\n`); writeLog(packet.Message); }
        else if (type === 'HandledError' || type === 'RuntimeError') {
          const message = packet?.Message ?? JSON.stringify(packet);
          if (type === 'RuntimeError') runtimeError = message;
          stderr.write(`${type}: ${message}\n`);
          writeLog(`${type}: ${message}`);
        } else if (type === 'OrderEvent' && packet?.Event) {
          const e = packet.Event;
          writeLog(`OrderEvent: ${e.Symbol?.Value ?? e.Symbol?.value ?? ''} ${e.Status ?? e.status} ${e.FillQuantity ?? e.fillQuantity ?? ''} @ ${e.FillPrice ?? e.fillPrice ?? ''}`);
        }
      },
    });
  } catch (e) {
    writeLog(`Error: ${e?.message ?? e}`);
    throw e;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (abortWatch) clearInterval(abortWatch);
    clearInterval(pidRefresh);
    try { fs.unlinkSync(pidFile); } catch {}
    logStream.end();
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.hasRuntimeError || result.status === 'RuntimeError') {
    stderr.write(`Live trading ended with a runtime error${runtimeError ?? result.error ? `: ${runtimeError ?? result.error}` : ''}\n`);
    stderr.write(`The results are stored in '${outputDir}' (see log.txt)\n`);
    return 1;
  }
  stdout.write(formatStatistics(result.statistics ?? {}));
  stdout.write(`\nLive trading of '${project.name}' ended (${result.status}) after ${seconds}s; the output is stored in '${outputDir}'\n`);
  return 0;
}

/**
 * How long the CLI waits after aborting the engine (a SIGINT the algorithm did not answer) before the process exits whatever
 * is still running: the kill switch's own wait plus the grace, so the cancellations of a slow exchange are not cut short
 */
export function abortExitDelayMs(config) {
  const killSwitchMs = Number(config?.['live-brokerage-kill-switch-timeout']);
  return (Number.isFinite(killSwitchMs) && killSwitchMs > 0 ? killSwitchMs : 60_000) + STOP_GRACE_MS;
}

/**
 * PROJECT → the output folder of its running deployment: a `pid` file naming a live process that keeps refreshing the file
 * (PID_REFRESH_MS). A file the deployment stopped refreshing names a pid that may belong to another process by now (a hard
 * death leaves the file behind, and the system reuses pids); such a folder is not a running deployment, and is named when
 * none is found, so the user knows which file to remove.
 * The folder is the one `live deploy` writes to: PROJECT/live, or <default-output-folder>/PROJECT/live with that option of
 * `quantlean config` (round 110: the commands looked under PROJECT only and found no deployment to stop with the option set).
 * @param {{dir: string, name: string}} project
 * @param {{requireRunning?: boolean, staleMs?: number, now?: number, userConfig?: object}} [o]
 */
export function findRunningDeployment(project, { requireRunning = true, staleMs = PID_STALE_MS, now = Date.now(), userConfig = readUserConfig() } = {}) {
  const root = path.join(projectOutputRoot(project, userConfig), 'live');
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((n) => fs.statSync(path.join(root, n)).isDirectory()).sort().reverse() : [];
  const stale = [];
  for (const name of dirs) {
    const dir = path.join(root, name);
    const pidFile = path.join(dir, 'pid');
    if (!fs.existsSync(pidFile)) continue;
    const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    if (!isAlive(pid)) continue;
    let age = 0;
    try { age = now - fs.statSync(pidFile).mtimeMs; } catch { continue; }
    if (age <= staleMs) return { dir, pid };
    stale.push(`${pidFile} names process ${pid}, alive, but the deployment has not refreshed the file for ${Math.round(age / 1000)} s: the pid probably belongs to another process since a crash of the deployment (remove the file)`);
  }
  if (requireRunning) throw new Error(`Project '${project.name}' has no live deployment running (no PROJECT/live/*/pid of a live process)${stale.length ? `; ${stale.join('; ')}` : ''}`);
  return null;
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/**
 * Writes command-<id>.json to the deployment folder and waits for result-<id>.json (the engine answers with a
 * CommandResultPacket). Returns the parsed result.
 */
export async function sendCommand(project, command, { stdout, timeoutMs = COMMAND_TIMEOUT_MS, cwd } = {}) {
  const { dir, pid } = findRunningDeployment(project);
  const id = command.Id ?? command.id ?? randomUUID();
  const payload = { ...command, Id: id };
  const tmp = path.join(dir, `.command-${id}.json.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, path.join(dir, `command-${id}.json`));
  const resultFile = path.join(dir, `result-${id}.json`);
  const started = Date.now();
  while (!fs.existsSync(resultFile)) {
    // a deployment that ended without answering is said at once (round 105), not after the minute a blocked engine is given
    if (!isAlive(pid) && !fs.existsSync(resultFile)) throw new Error(`The live deployment (pid ${pid}) ended before answering command ${id} (folder ${dir}); see log.txt there`);
    if (Date.now() - started > timeoutMs) {
      const taken = !fs.existsSync(path.join(dir, `command-${id}.json`));
      throw new Error(`The live deployment did not answer command ${id} within ${timeoutMs / 1000}s (folder ${dir}): ${taken ? 'the engine took the command but has not answered, it may be blocked in a brokerage or history call' : 'the engine has not read the command, it may be blocked or stepping slowly'}; see log.txt there`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  // the deployment writes the file whole (a rename); a reader that still sees a partial file waits for the next poll
  let result;
  for (;;) {
    try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); break; }
    catch (e) { if (Date.now() - started > timeoutMs) throw e; await new Promise((r) => setTimeout(r, 50)); }
  }
  // LEAN's CommandResultPacket.Success is a nullable: a payload handed to the strategy's onCommand that returned no verdict
  // is neither a success nor a failure, and is reported as such (round 104; before, it printed "Failed" and exited 0)
  const success = result.Success ?? result.success ?? null;
  const error = result.Error ?? result.error;
  const name = result.CommandName ?? result.commandName ?? command.$type?.split(',')[0]?.split('.').pop() ?? 'the command';
  const verdict = success === true ? 'Successfully executed' : success === false ? 'Failed to execute' : 'Executed';
  stdout?.write(`${verdict} ${name} on '${project.name}'${success === false && error ? `: ${error}` : success === null ? " (the strategy's onCommand returned no verdict)" : ''}\n`);
  return { ...result, success, id, dir, pid };
}

/**
 * `live stop`: the QuitCommand's result says the engine took the stop, not that the deployment ended (onEndOfAlgorithm,
 * the result files, the brokerage's stop, the pid file). The deployment is waited for, bounded, and both states are told
 * apart (round 104).
 */
export async function waitForDeploymentEnd({ dir, pid, timeoutMs = 60_000 }) {
  const pidFile = path.join(dir, 'pid');
  const started = Date.now();
  while (fs.existsSync(pidFile) && isAlive(pid)) {
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
  return true;
}

async function stopDeployment(project, ctx) {
  const result = await sendCommand(project, leanCommand('QuitCommand', {}), ctx);
  if (result.success === false) return result;
  const ended = await waitForDeploymentEnd({ dir: result.dir, pid: result.pid, timeoutMs: ctx.timeoutMs ?? COMMAND_TIMEOUT_MS });
  if (ended) ctx.stdout?.write(`Live trading of '${project.name}' stopped (the deployment in '${result.dir}' has ended)\n`);
  else ctx.stdout?.write(`The deployment took the stop but is still running after ${(ctx.timeoutMs ?? COMMAND_TIMEOUT_MS) / 1000}s (finishing onEndOfAlgorithm, the result files or the brokerage's stop); see log.txt in '${result.dir}'\n`);
  return result;
}

/** LEAN command JSON; unset fields are left out (a null for an enum such as SecurityType fails LEAN's deserializer) */
const leanCommand = (name, fields) => ({
  $type: `QuantConnect.Commands.${name}, QuantConnect.Common`,
  ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined)),
});

function projectAction(fn) {
  return async (ctx) => {
    const project = resolveProject(ctx.args.PROJECT, { cwd: ctx.cwd ?? process.cwd() });
    const result = await fn(project, ctx);
    return result?.success === false ? 1 : 0;
  };
}

export const liveStopCommand = {
  name: 'stop',
  summary: 'Stop live trading for a certain project.',
  description: 'Stop live trading for a certain project: the algorithm runs onEndOfAlgorithm, stores its final results and the process exits. The command returns once the deployment has ended (or says that it is still finishing after a minute).',
  args: [{ name: 'PROJECT' }],
  options: commonOptions,
  action: projectAction((project, ctx) => stopDeployment(project, ctx)),
};

export const liveLiquidateCommand = {
  name: 'liquidate',
  summary: 'Stop live trading and liquidate existing positions for a certain project.',
  description: 'Liquidates the whole portfolio (or one ticker with --ticker) of the running deployment; the algorithm keeps running.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--ticker'], metavar: 'TEXT', help: 'The ticker of the symbol to liquidate (defaults to the whole portfolio)' },
    { flags: ['--security-type'], type: 'choice', choices: SECURITY_TYPES, help: 'The security type of the symbol to liquidate' },
    { flags: ['--market'], metavar: 'TEXT', help: 'The market of the symbol to liquidate' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => sendCommand(project, leanCommand('LiquidateCommand', {
    Ticker: ctx.options.ticker ?? null, SecurityType: ctx.options['security-type'] ?? null, Market: ctx.options.market?.toLowerCase() ?? null,
  }), ctx)),
};

export const liveSubmitOrderCommand = {
  name: 'submit-order',
  summary: 'Submit an order to a live trading project.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--ticker'], metavar: 'TEXT', required: true, help: 'The ticker of the symbol to submit an order for' },
    { flags: ['--security-type'], type: 'choice', choices: SECURITY_TYPES, default: 'Equity', help: 'The security type of the symbol' },
    { flags: ['--market'], metavar: 'TEXT', default: 'usa', help: 'The market of the symbol (LEAN market names are lower case: usa, oanda, binance, ...)' },
    { flags: ['--order-type'], type: 'choice', choices: ['Market', 'Limit', 'StopMarket', 'StopLimit', 'MarketOnOpen', 'MarketOnClose'], default: 'Market', help: 'The order type' },
    { flags: ['--quantity'], metavar: 'FLOAT', type: 'float', required: true, help: 'The number of units to buy (positive) or sell (negative)' },
    { flags: ['--limit-price'], metavar: 'FLOAT', type: 'float', help: 'The limit price of the order' },
    { flags: ['--stop-price'], metavar: 'FLOAT', type: 'float', help: 'The stop price of the order' },
    { flags: ['--tag'], metavar: 'TEXT', help: 'The tag of the order' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => sendCommand(project, leanCommand('OrderCommand', {
    Ticker: ctx.options.ticker, SecurityType: ctx.options['security-type'], Market: ctx.options.market.toLowerCase(), OrderType: ctx.options['order-type'],
    Quantity: ctx.options.quantity, LimitPrice: ctx.options['limit-price'] ?? 0, StopPrice: ctx.options['stop-price'] ?? 0, Tag: ctx.options.tag ?? '',
  }), ctx)),
};

export const liveCancelOrderCommand = {
  name: 'cancel-order',
  summary: 'Cancel an open order of a live trading project.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--order-id'], metavar: 'INTEGER', type: 'int', required: true, help: 'The id of the order to cancel' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => sendCommand(project, leanCommand('CancelOrderCommand', { OrderId: ctx.options['order-id'] }), ctx)),
};

export const liveUpdateOrderCommand = {
  name: 'update-order',
  summary: 'Update an open order of a live trading project.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--order-id'], metavar: 'INTEGER', type: 'int', required: true, help: 'The id of the order to update' },
    { flags: ['--quantity'], metavar: 'FLOAT', type: 'float', help: 'The new quantity' },
    { flags: ['--limit-price'], metavar: 'FLOAT', type: 'float', help: 'The new limit price' },
    { flags: ['--stop-price'], metavar: 'FLOAT', type: 'float', help: 'The new stop price' },
    { flags: ['--tag'], metavar: 'TEXT', help: 'The new tag' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => sendCommand(project, leanCommand('UpdateOrderCommand', {
    OrderId: ctx.options['order-id'], Quantity: ctx.options.quantity ?? null, LimitPrice: ctx.options['limit-price'] ?? null,
    StopPrice: ctx.options['stop-price'] ?? null, Tag: ctx.options.tag ?? null,
  }), ctx)),
};

export const liveAddSecurityCommand = {
  name: 'add-security',
  summary: 'Add a security to a live trading project.',
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--ticker'], metavar: 'TEXT', required: true, help: 'The ticker of the security to add' },
    { flags: ['--security-type'], type: 'choice', choices: SECURITY_TYPES, default: 'Equity', help: 'The security type' },
    { flags: ['--resolution'], type: 'choice', choices: ['Tick', 'Second', 'Minute', 'Hour', 'Daily'], default: 'Minute', help: 'The resolution' },
    { flags: ['--market'], metavar: 'TEXT', default: 'usa', help: 'The market (LEAN market names are lower case)' },
    { flags: ['--fill-data-forward'], type: 'boolean', default: true, help: 'Fill data forward' },
    { flags: ['--leverage'], metavar: 'FLOAT', type: 'float', default: 0, help: 'The leverage (0 for the brokerage default)' },
    { flags: ['--extended-market-hours'], type: 'boolean', help: 'Subscribe to extended market hours' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => sendCommand(project, leanCommand('AddSecurityCommand', {
    Symbol: ctx.options.ticker, SecurityType: ctx.options['security-type'], Resolution: ctx.options.resolution, Market: ctx.options.market.toLowerCase(),
    FillDataForward: ctx.options['fill-data-forward'] !== false, Leverage: ctx.options.leverage ?? 0, ExtendedMarketHours: !!ctx.options['extended-market-hours'],
  }), ctx)),
};

export const liveCommandCommand = {
  name: 'command',
  summary: 'Send a command to a live trading project.',
  description: `Send a command to a live trading project. --data is the JSON of the command: a LEAN command with "$type"
  (e.g. {"$type": "QuantConnect.Commands.LiquidateCommand, QuantConnect.Common"}) or any payload handled by the strategy's onCommand.`,
  args: [{ name: 'PROJECT' }],
  options: [
    { flags: ['--data'], metavar: 'JSON', required: true, help: 'The JSON payload of the command' },
    ...commonOptions,
  ],
  action: projectAction((project, ctx) => {
    let command;
    try { command = JSON.parse(ctx.options.data); } catch (e) { throw new Error(`--data is not valid JSON: ${e.message}`); }
    if (!command || typeof command !== 'object' || Array.isArray(command)) throw new Error('--data must be a JSON object');
    return sendCommand(project, command, ctx);
  }),
};

export const liveCommand = {
  name: 'live',
  summary: 'Interact with the local machine.',
  description: 'Live trade projects locally with the quantlean engine and control running deployments.',
  options: [],
  commands: [liveDeployCommand, liveStopCommand, liveLiquidateCommand, liveSubmitOrderCommand, liveCancelOrderCommand, liveUpdateOrderCommand, liveAddSecurityCommand, liveCommandCommand],
};
