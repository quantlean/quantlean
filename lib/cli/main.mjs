/**
 * quantlean command line, modelled on lean-cli (click): one declarative command table → parsing and --help.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, annotatePaths, formatHelp } from './args.mjs';
import { initCommand } from './commands/init.mjs';
import { createProjectCommand, deleteProjectCommand } from './commands/project.mjs';
import { backtestCommand } from './commands/backtest.mjs';
import { logsCommand } from './commands/logs.mjs';
import { configCommand } from './commands/config.mjs';
import { liveCommand, extendLiveDeployOptions } from './commands/live.mjs';
import { optimizeCommand } from './commands/optimize.mjs';
import { dataCommand } from './commands/data.mjs';
import { buildCommand } from './commands/build.mjs';
import { objectStoreCommand } from './commands/object-store.mjs';
import { libraryCommand } from './commands/library.mjs';
import { reportCommand } from './commands/report.mjs';
import { researchCommand } from './commands/research.mjs';

const packageJson = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), 'utf8'));

export function buildCli() {
  return annotatePaths({
    name: 'quantlean',
    version: packageJson.version,
    summary: 'QuantConnect LEAN for Node.js: backtest, live trade and research TypeScript strategies locally.',
    description: `QuantConnect LEAN for Node.js: backtest, live trade and research TypeScript strategies locally.

  Start with "quantlean init" in an empty directory, then "quantlean create-project NAME" and "quantlean backtest NAME".
  "quantlean live deploy NAME --data-provider-live MODULE" runs the strategy on the paper brokerage with live data from a JavaScript module.`,
    options: [],
    commands: [backtestCommand, buildCommand, configCommand, createProjectCommand, dataCommand, deleteProjectCommand, initCommand, libraryCommand, liveCommand, logsCommand, objectStoreCommand, optimizeCommand, reportCommand, researchCommand],
  });
}

/**
 * @returns {Promise<number>} exit code
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const cli = buildCli();
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  try {
    extendLiveDeployOptions(argv, { cwd: io.cwd ?? process.cwd() }); // `live deploy --brokerage X`: X's settings become flags
    return await run(cli, argv, { stdout, stderr, env: io.env ?? process.env });
  } catch (e) {
    const verbose = argv.includes('--verbose');
    stderr.write(`Error: ${e?.message ?? e}\n`);
    if (verbose && e?.stack) stderr.write(`${e.stack}\n`);
    if (e?.managedStack && verbose) stderr.write(`${e.managedStack}\n`);
    return typeof e?.exitCode === 'number' ? e.exitCode : 1;
  }
}

export { formatHelp };
