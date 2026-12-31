/**
 * quantlean report: HTML (and optionally PDF) report of a backtest from its LEAN result JSON, lean-cli flags.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadWorkspace, findLeanConfig, latestOutputDir, parseJsonWithComments, projectOutputRoot, readUserConfig } from '../workspace.mjs';
import { listProjects } from './logs.mjs';
import { loadResult, renderReport } from '../../report/report.mjs';
import { debugLogger, verboseOption } from '../verbose.mjs';

/** the `<algorithm-id>.json` of a run folder (not the summary / order events / config) */
export function resultFileOf(runDir) {
  if (!runDir || !fs.existsSync(runDir)) return null;
  const names = fs.readdirSync(runDir).filter((n) => n.endsWith('.json') && !/-summary\.json$|-order-events\.json$|^optimizer-config\.json$|-portfolio\.json$/.test(n));
  if (!names.length) return null;
  // the one with charts
  for (const n of names) {
    try { const j = JSON.parse(fs.readFileSync(path.join(runDir, n), 'utf8')); if (j.charts || j.Charts) return path.join(runDir, n); } catch {}
  }
  return null;
}

/**
 * The project a result file belongs to: the nearest folder above it holding a config.json; or, for a run written under
 * `default-output-folder` (<folder>/<project name>/backtests/...), the project of that name in the workspace (round 110)
 * @param {string} file
 * @param {{workspaceDir?: string|null, userConfig?: object}} [o]
 */
export function findProjectDirectory(file, { workspaceDir = null, userConfig = readUserConfig() } = {}) {
  let dir = path.dirname(path.resolve(file));
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'config.json'))) return dir;
    dir = path.dirname(dir);
  }
  const folder = userConfig?.['default-output-folder'] ? path.resolve(String(userConfig['default-output-folder'])) : null;
  if (folder && workspaceDir) {
    const relative = path.relative(folder, path.resolve(file));
    const name = relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative.split(path.sep)[0] : null;
    const project = name ? listProjects(workspaceDir).find((p) => path.basename(p) === name) : null;
    if (project) return project;
  }
  return null;
}

export const reportCommand = {
  name: 'report',
  summary: 'Generate a report of a backtest.',
  description: `Generate a report of a backtest.

  The report is the LEAN Report Creator's layout (key statistics, monthly/annual/cumulative/daily returns, drawdown,
  returns per trade, asset allocation, rolling beta and Sharpe, margin and exposure, crisis events, parameters) rendered
  in JavaScript from the result JSON of the backtest, with inline SVG charts.

  If --backtest-results is not given, a report is generated for the most recent local backtest of the workspace.
  The name, description and version are optional and will be blank if not given. If the given backtest data source file
  is stored in a project directory (or one of its subdirectories, like the default <project>/backtests/<timestamp>),
  the default name is the name of the project directory and the default description is the description stored in the
  project's config.json file.

  --pdf needs Playwright (npm install playwright) and its Chromium: the HTML is printed to <destination>.pdf.`,
  options: [
    { flags: ['--backtest-results'], metavar: 'FILE', help: 'Path to the JSON file containing the backtest results' },
    { flags: ['--live-results'], metavar: 'FILE', help: 'Path to the JSON file containing the live trading results' },
    { flags: ['--report-destination'], metavar: 'FILE', help: 'Path where the generated report is stored as HTML (defaults to ./report.html)' },
    { flags: ['--css'], metavar: 'FILE', help: 'Path where the CSS override file is stored' },
    { flags: ['--html'], metavar: 'FILE', help: 'Path where the custom HTML template file is stored' },
    { flags: ['--strategy-name'], metavar: 'TEXT', help: 'Name of the strategy, will appear at the top-right corner of each page' },
    { flags: ['--strategy-version'], metavar: 'TEXT', help: 'Version number of the strategy, will appear next to the project name' },
    { flags: ['--strategy-description'], metavar: 'TEXT', help: "Description of the strategy, will appear under the 'Strategy Description' section" },
    { flags: ['--overwrite'], type: 'boolean', help: 'Overwrite --report-destination, and its PDF version with --pdf, if they already contain a file' },
    { flags: ['--pdf'], type: 'boolean', help: 'Create a PDF version along with the HTML version of the report' },
    { flags: ['-d', '--detach'], type: 'boolean', hidden: true, help: 'Accepted for lean-cli compatibility (the report is generated in process)' },
    { flags: ['--image'], metavar: 'TEXT', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--update'], type: 'boolean', hidden: true, help: 'Accepted for lean-cli compatibility and ignored' },
    { flags: ['--lean-config'], metavar: 'FILE', help: 'The Lean configuration file that should be used (defaults to the nearest lean.json)' },
    verboseOption,
  ],
  async action({ options, stdout, stderr, cwd = process.cwd() }) {
    const debug = debugLogger(options, stdout);
    const destination = path.resolve(cwd, options['report-destination'] ?? 'report.html');
    debug(`Report destination ${destination}${options.pdf ? ' and its PDF version' : ''}${options.overwrite ? ', overwriting' : ''}`);
    const pdfDestination = destination.toLowerCase().endsWith('.pdf') ? `${destination}.pdf` : destination.replace(/\.[^.]*$/, '') + '.pdf';
    for (const d of options.pdf ? [destination, pdfDestination] : [destination]) {
      if (fs.existsSync(d) && fs.statSync(d).isDirectory()) throw new Error(`${d} is a directory, use a --report-destination whose PDF version is not one`);
      if (fs.existsSync(d) && !options.overwrite) throw new Error(`${d} already exists, use --overwrite to overwrite it`);
    }
    let backtestFile = options['backtest-results'] ? path.resolve(cwd, options['backtest-results']) : null;
    const userConfig = readUserConfig();
    // the workspace, when there is one: the latest backtest is looked for in it, and a run written under default-output-folder
    // is matched back to its project through it; with --backtest-results a workspace is optional
    const leanConfigFile = findLeanConfig(cwd, options['lean-config']);
    const workspaceDir = leanConfigFile ? path.dirname(leanConfigFile) : null;
    if (!backtestFile) {
      const workspace = loadWorkspace({ cwd, leanConfig: options['lean-config'] });
      debug(`No --backtest-results: looking for the latest backtest of the workspace ${workspace.dir} (Lean configuration ${workspace.file})`);
      // the runs live where `backtest` wrote them: PROJECT/backtests, or <default-output-folder>/PROJECT/backtests (round 110)
      const runs = [workspace.dir, ...listProjects(workspace.dir)].map((p) => latestOutputDir(projectOutputRoot({ dir: p, name: path.basename(p) }, userConfig), 'backtests')).filter(Boolean).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
      for (const r of runs) debug(`Candidate ${r}`);
      const latest = runs.pop();
      if (!latest) throw new Error('No output backtests directories were found. Make sure you run a backtest or live deployment first.');
      backtestFile = resultFileOf(latest);
      debug(`Newest run ${latest}: result file ${backtestFile ?? 'not found'}`);
      if (!backtestFile) throw new Error('Could not find a recent backtest result file, please use the --backtest-results option');
    } else debug(`Backtest results from ${backtestFile}`);
    if (!fs.existsSync(backtestFile)) throw new Error(`${backtestFile} does not exist`);
    const liveFile = options['live-results'] ? path.resolve(cwd, options['live-results']) : null;
    if (liveFile && !fs.existsSync(liveFile)) throw new Error(`${liveFile} does not exist`);
    stdout.write(liveFile ? `Generating a report from '${backtestFile}' and '${liveFile}'\n` : `Generating a report from '${backtestFile}'\n`);

    const projectDir = findProjectDirectory(backtestFile, { workspaceDir, userConfig });
    debug(projectDir ? `The result file lies in the project ${projectDir} (config.json found)` : 'The result file lies outside a project: no default name or description');
    let name = options['strategy-name'];
    let description = options['strategy-description'];
    if (projectDir) {
      name ??= path.basename(projectDir);
      if (description == null) {
        try { description = parseJsonWithComments(fs.readFileSync(path.join(projectDir, 'config.json'), 'utf8')).description ?? ''; } catch { description = ''; }
      }
    }
    debug(`Strategy name '${name ?? ''}', version '${options['strategy-version'] ?? ''}', description ${JSON.stringify(description ?? '')}`);
    const backtest = loadResult(backtestFile);
    debug(`Loaded ${backtestFile}: ${Object.keys(backtest?.charts ?? backtest?.Charts ?? {}).length} chart(s), ${Object.keys(backtest?.statistics ?? backtest?.Statistics ?? {}).length} statistic(s)`);
    if (options.css) debug(`CSS override from ${path.resolve(cwd, options.css)}`);
    if (options.html) debug(`HTML template from ${path.resolve(cwd, options.html)}`);
    const started = Date.now();
    const html = renderReport({
      backtest,
      live: liveFile ? loadResult(liveFile) : null,
      name: name ?? '', version: options['strategy-version'] ?? '', description: description ?? '',
      css: options.css ? fs.readFileSync(path.resolve(cwd, options.css), 'utf8') : '',
      template: options.html ? fs.readFileSync(path.resolve(cwd, options.html), 'utf8') : undefined,
    });
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, html);
    debug(`Rendered ${Buffer.byteLength(html)} bytes of HTML in ${Date.now() - started} ms and wrote ${destination}`);
    stdout.write(`Successfully generated report to '${destination}'\n`);
    if (options.pdf) {
      await printPdf(destination, pdfDestination, { cwd, stderr, debug });
      stdout.write(`Successfully generated PDF report to '${pdfDestination}'\n`);
    }
    return 0;
  },
};

async function printPdf(htmlFile, pdfFile, { cwd, debug = () => {} }) {
  let playwright = null;
  for (const from of [path.join(cwd, 'package.json'), path.join(process.cwd(), 'package.json'), import.meta.url]) {
    try { playwright = createRequire(from)('playwright'); debug(`Playwright resolved from ${from}`); break; } catch { debug(`Playwright not resolvable from ${from}`); }
  }
  if (!playwright) {
    try { playwright = await import('playwright'); debug('Playwright resolved from the global/default import'); } catch {}
  }
  if (!playwright?.chromium) throw new Error('--pdf needs Playwright: run "npm install playwright && npx playwright install chromium" (in the workspace or globally) and try again');
  const browser = await playwright.chromium.launch();
  debug(`Chromium ${browser.version()} launched, printing ${htmlFile} to ${pdfFile} (A4)`);
  try {
    const page = await browser.newPage();
    await page.goto(`file://${htmlFile}`, { waitUntil: 'load' });
    await page.pdf({ path: pdfFile, format: 'A4', printBackground: true });
    debug(`PDF written: ${fs.statSync(pdfFile).size} bytes`);
  } finally {
    await browser.close();
  }
}
