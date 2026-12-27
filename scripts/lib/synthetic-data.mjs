/**
 * Synthetic market data from LEAN's own RandomDataGenerator: the unpatched ToolBox of the clean checkout
 * (scripts/native-reference.mjs --prepare), a fixed seed per job, written once into a data folder of the repository.
 * A job is skipped when its marker in <dataFolder>/.generated/<id>.json matches the spec (seed, LEAN commit, options).
 * Shared by scripts/native-reference.mjs --synthetic (tests/regression/synthetic-data.json) and scripts/fuzz-synthetic.mjs
 * (tests/fuzz/cases.json).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * @param {object} o
 * @param {string} o.leanDir clean LEAN checkout with ToolBox/bin/Release (built here when missing) and Data/ for the auxiliary files
 * @param {string} o.dotnet the dotnet executable
 * @param {string} o.dataFolder where the data goes
 * @param {string} o.leanCommit the checkout's commit, part of the marker
 * @param {{ auxiliary: string[], seed: number, jobs: object[] }} o.spec jobs: { id, seed?, securityType, market?, ...RandomDataGenerator options in camelCase }
 */
export function generateSyntheticData({ leanDir, dotnet, dataFolder, leanCommit, spec }) {
  fs.mkdirSync(dataFolder, { recursive: true });
  // LEAN reads these from the data folder at start-up; the generator does not write them
  for (const file of spec.auxiliary) {
    const target = path.join(dataFolder, file);
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(leanDir, 'Data', file), target);
  }
  const toolboxDir = path.join(leanDir, 'ToolBox', 'bin', 'Release');
  if (!fs.existsSync(path.join(toolboxDir, 'QuantConnect.ToolBox.dll'))) {
    execFileSync(dotnet, ['build', 'ToolBox/QuantConnect.ToolBox.csproj', '-c', 'Release', '-nologo', '-v', 'q'], { cwd: leanDir, stdio: 'inherit' });
  }
  // the generator writes map and factor files but does not create their directories
  for (const job of spec.jobs) {
    const market = job.market ?? { Equity: 'usa', Option: 'usa', Forex: 'oanda', Cfd: 'oanda', Future: 'cme', Crypto: 'coinbase' }[job.securityType];
    const type = job.securityType === 'Option' ? 'equity' : job.securityType.toLowerCase();
    for (const sub of ['map_files', 'factor_files']) fs.mkdirSync(path.join(dataFolder, type, market, sub), { recursive: true });
  }
  const markers = path.join(dataFolder, '.generated');
  fs.mkdirSync(markers, { recursive: true });
  for (const job of spec.jobs) {
    const marker = path.join(markers, `${job.id}.json`);
    const wanted = JSON.stringify({ seed: spec.seed, lean: leanCommit, ...job }, null, 1) + '\n';
    if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === wanted) { console.error(`generated  ${job.id} (unchanged)`); continue; }
    // the ToolBox reads config.json from its working directory: a scratch directory points it at the synthetic folder
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-toolbox-'));
    fs.writeFileSync(path.join(cwd, 'config.json'), JSON.stringify({
      'data-folder': dataFolder + path.sep, 'composer-dll-directory': toolboxDir, 'log-handler': 'QuantConnect.Logging.ConsoleLogHandler',
    }));
    const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
    const toolboxArgs = ['--app=RandomDataGenerator', `--random-seed=${job.seed ?? spec.seed}`];
    for (const [key, value] of Object.entries(job)) {
      if (key === 'id' || key === 'seed') continue;
      toolboxArgs.push(`--${kebab(key)}=${Array.isArray(value) ? value.join(',') : String(value)}`);
    }
    console.error(`generating ${job.id}: ${toolboxArgs.slice(1).join(' ')}`);
    const started = Date.now();
    const log = fs.openSync(path.join(cwd, 'toolbox.log'), 'w');
    try {
      execFileSync(dotnet, [path.join(toolboxDir, 'QuantConnect.ToolBox.dll'), ...toolboxArgs], { cwd, stdio: ['ignore', log, log], env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' } });
    } catch (e) {
      fs.closeSync(log);
      throw new Error(`${job.id}: the generator failed, see ${path.join(cwd, 'toolbox.log')}\n${e.message}`);
    }
    fs.closeSync(log);
    const errors = fs.readFileSync(path.join(cwd, 'toolbox.log'), 'utf8').split('\n').filter((l) => / ERROR:: /.test(l) && !/market-hours-database/.test(l));
    if (errors.length) console.error(`  ${errors.length} error line(s) in the generator log ${path.join(cwd, 'toolbox.log')}:\n  ${errors.slice(0, 3).join('\n  ')}`);
    else fs.rmSync(cwd, { recursive: true, force: true });
    fs.writeFileSync(marker, wanted);
    console.error(`generated  ${job.id} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  }
}
