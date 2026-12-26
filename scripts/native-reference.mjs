// Reference statistics from an unpatched, natively run LEAN for the algorithms that have no IRegressionAlgorithmDefinition.
//
// The regression catalog (tests/regression/catalog.json) carries the expected statistics that LEAN's own authors wrote
// into the C# regression algorithms. The other algorithms with a Python twin (demos, templates) have none, so their
// reference is computed here: the C# algorithm runs in LEAN itself — the Launcher of a clean checkout of the pinned
// upstream commit, without lean/patches, on .NET, not in wasm — and its statistics become the expectation that both
// the wasm C# run (tests/regression/csharp.test.mjs) and the TypeScript port (typescript.test.mjs) must reproduce.
//
// Only algorithms whose reference is certain are kept: the run must complete without a runtime error, every run
// (--runs, default 2) must produce identical statistics, the backtest must have an end date (an open-ended one ends
// "today" and drifts with the calendar), and an algorithm whose data requests failed must still have traded (one whose
// data is not in the repository completes with zero orders — a reference of nothing). Runs with failed data requests
// that traded are kept and marked "partialData"; a run with every data request served but no orders is a legitimate
// reference (the algorithm does not trade by design).
//
//   node scripts/native-reference.mjs --prepare            # git worktree of lean/upstream HEAD in .cache/lean-clean + dotnet build
//   node scripts/native-reference.mjs                      # every candidate (.cs with a .py twin, not in the catalog)
//   node scripts/native-reference.mjs Name1 Name2          # only these
//   node scripts/native-reference.mjs --synthetic           # tests/regression/synthetic-data.json: generate the data, run its algorithms
//   options: --lean DIR (default .cache/lean-clean) --runs N (2) --jobs N (2) --out FILE (tests/regression/native-reference.json)
//            --keep-rejected (write the rejected ones too, under "rejected", for the report)
//
// Synthetic data (--synthetic): algorithms whose data is not in the repository (QuantConnect's licensed minute data) run
// on data from LEAN's own RandomDataGenerator — the unpatched ToolBox of the clean checkout, a fixed seed, written once
// into tests/regression/synthetic-data (committed; a job is skipped when its marker in .generated/ matches the spec).
// Native LEAN, the wasm engine and the TypeScript ports then read the same files: the reference says nothing about real
// markets, but it proves the three agree. Entries carry dataFolder (relative to the repository) and synthetic: true.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const prepare = flag('--prepare');
const synthetic = flag('--synthetic');
const keepRejected = flag('--keep-rejected');
const leanDir = path.resolve(opt('--lean', path.join(repoRoot, '.cache', 'lean-clean')));
const runs = Number(opt('--runs', '2'));
const jobs = Number(opt('--jobs', '2'));
const outFile = path.resolve(opt('--out', path.join(repoRoot, 'tests', 'regression', 'native-reference.json')));
const names = args;

const upstream = path.join(repoRoot, 'lean', 'upstream');
const launcherDir = path.join(leanDir, 'Launcher', 'bin', 'Release');
const dotnet = process.env.DOTNET || 'dotnet';

if (prepare) {
  const head = execFileSync('git', ['-C', upstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!fs.existsSync(leanDir)) {
    fs.mkdirSync(path.dirname(leanDir), { recursive: true });
    execFileSync('git', ['-C', upstream, 'worktree', 'add', '--detach', leanDir, head], { stdio: 'inherit' });
  } else {
    execFileSync('git', ['-C', leanDir, 'checkout', '--detach', head], { stdio: 'inherit' });
  }
  const dirty = execFileSync('git', ['-C', leanDir, 'status', '--short'], { encoding: 'utf8' }).trim();
  if (dirty) throw new Error(`${leanDir} is not a clean checkout:\n${dirty}`);
  execFileSync(dotnet, ['build', 'Launcher/QuantConnect.Lean.Launcher.csproj', '-c', 'Release', '-nologo', '-v', 'q'], { cwd: leanDir, stdio: 'inherit' });
  console.error(`prepared ${leanDir} at ${head.slice(0, 7)}`);
  if (!names.length && args.length === 0) process.exit(0);
}
if (!fs.existsSync(path.join(launcherDir, 'QuantConnect.Lean.Launcher.dll'))) {
  throw new Error(`${launcherDir} has no built Launcher: run with --prepare first`);
}
const leanCommit = execFileSync('git', ['-C', leanDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (execFileSync('git', ['-C', leanDir, 'status', '--short'], { encoding: 'utf8' }).trim()) throw new Error(`${leanDir} has local changes; the reference must come from the unpatched LEAN`);

const csDir = path.join(upstream, 'Algorithm.CSharp');
const pyDir = path.join(upstream, 'Algorithm.Python');
const catalog = new Set(JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'regression', 'catalog.json'), 'utf8')).map((a) => a.name));

function candidates() {
  const out = [];
  for (const file of fs.readdirSync(csDir).sort()) {
    if (!file.endsWith('.cs')) continue;
    const name = file.slice(0, -3);
    if (catalog.has(name) || !fs.existsSync(path.join(pyDir, `${name}.py`))) continue;
    const source = fs.readFileSync(path.join(csDir, file), 'utf8');
    if (new RegExp(`abstract\\s+class\\s+${name}\\b`).test(source)) continue; // a base class, not an algorithm
    if (!new RegExp(`class\\s+${name}\\s*:`).test(source)) continue; // a library, not an algorithm
    out.push(name);
  }
  return out;
}

let dataFolder = path.join(leanDir, 'Data');
let dataFolderRelative = null; // written to the entries when the data is not the upstream data folder
let syntheticNames = null;
let syntheticExcluded = {};

if (synthetic) {
  const spec = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'regression', 'synthetic-data.json'), 'utf8'));
  dataFolderRelative = spec.folder;
  dataFolder = path.join(repoRoot, spec.folder);
  syntheticNames = spec.algorithms;
  syntheticExcluded = spec.excluded ?? {};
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

function runOnce(name, resultsDir) {
  fs.rmSync(resultsDir, { recursive: true, force: true });
  fs.mkdirSync(resultsDir, { recursive: true });
  return new Promise((resolve) => {
    const child = spawn(dotnet, ['QuantConnect.Lean.Launcher.dll', '--config', 'config.json',
      '--algorithm-type-name', name, '--algorithm-location', 'QuantConnect.Algorithm.CSharp.dll',
      '--data-folder', dataFolder, '--results-destination-folder', resultsDir, '--close-automatically', 'true'],
    { cwd: launcherDir, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60 * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(resultsDir, 'stdout.log'), out);
      const resultFile = path.join(resultsDir, `${name}.json`);
      let result = null;
      if (fs.existsSync(resultFile)) result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      // LEAN asks for an open-interest file on every calendar day, weekends and holidays included; no data folder has
      // them (the upstream one included), so an open-interest request for a day without a trade or quote file is not
      // missing data (a missing trade or quote file on a trading day is counted on its own)
      const benign = (request) => /_openinterest/.test(request)
        && !fs.existsSync(path.join(dataFolder, request.replace('_openinterest', '_trade'))) && !fs.existsSync(path.join(dataFolder, request.replace('_openinterest', '_quote')));
      const failed = fs.readdirSync(resultsDir).filter((f) => f.startsWith('failed-data-requests'))
        .reduce((n, f) => n + fs.readFileSync(path.join(resultsDir, f), 'utf8').split('\n').filter((l) => l && !benign(l)).length, 0);
      const m = /Processing total of ([\d,]+) data points/.exec(out);
      resolve({
        code,
        status: result?.state?.Status ?? 'NoResult',
        runtimeError: result?.state?.RuntimeError || (result ? '' : out.split('\n').filter((l) => /ERROR|Exception/.test(l)).slice(-2).join(' | ')),
        statistics: result?.statistics ?? null,
        orders: result ? Object.keys(result.orders ?? {}).length : 0,
        failedDataRequests: failed,
        totalDataPoints: m ? Number(m[1].replace(/,/g, '')) : -1,
      });
    });
  });
}

async function runAlgorithm(name, scratch) {
  const attempts = [];
  for (let i = 0; i < runs; i++) attempts.push(await runOnce(name, path.join(scratch, name, String(i + 1))));
  const first = attempts[0];
  const source = fs.readFileSync(path.join(csDir, `${name}.cs`), 'utf8').replace(/\/\/.*$/gm, '');
  const openEnded = !/SetEndDate\s*\(/.test(source); // ends "today": the statistics drift with the calendar
  const identical = attempts.every((a) => JSON.stringify(a.statistics) === JSON.stringify(first.statistics) && a.status === first.status);
  let reject = null;
  const network = /\bDownload\s*\(|HttpClient|WebClient|SignalExport\.|Intrinio|Tiingo/.test(source);
  if (network) reject = 'reaches the network (Download/HttpClient/signal export/third-party data): not reproducible offline';
  else if (openEnded) reject = 'no SetEndDate: the backtest ends today and its statistics change with the calendar';
  else if (first.status !== 'Completed') reject = `status ${first.status}${first.runtimeError ? `: ${first.runtimeError.slice(0, 200)}` : ''}`;
  else if (first.runtimeError) reject = `runtime error: ${first.runtimeError.slice(0, 200)}`;
  else if (!first.statistics) reject = 'no statistics';
  else if (!identical) reject = `statistics differ between ${runs} runs`;
  else if (first.orders === 0 && first.failedDataRequests > 0) reject = `no orders, ${first.failedDataRequests} data requests failed: the data is not in the repository`;
  return { name, attempts, reject, partialData: !reject && first.failedDataRequests > 0 };
}

const list = names.length ? names : syntheticNames ?? candidates();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-native-'));
console.error(`native reference: ${list.length} algorithm(s), ${runs} run(s) each, ${jobs} in parallel; LEAN ${leanCommit.slice(0, 7)} at ${leanDir}`);
const results = [];
let next = 0;
async function worker() {
  while (next < list.length) {
    const name = list[next++];
    const started = Date.now();
    const r = await runAlgorithm(name, scratch);
    results.push(r);
    const a = r.attempts[0];
    console.error(`${r.reject ? 'reject' : 'ok    '} ${name} (${((Date.now() - started) / 1000).toFixed(0)}s, ${a.orders} orders, ${a.failedDataRequests} failed data requests)${r.reject ? `: ${r.reject}` : r.partialData ? ' [partial data]' : ''}`);
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, list.length) }, worker));
results.sort((a, b) => a.name.localeCompare(b.name));

const previous = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { algorithms: {}, rejected: {} };
// a full run of the upstream-data candidates rewrites the file; a named run or the synthetic set merges into it
const merge = names.length > 0 || synthetic;
const output = { lean: leanCommit, generatedAt: new Date().toISOString(), runs, algorithms: merge ? { ...previous.algorithms } : {}, rejected: merge ? { ...previous.rejected } : {} };
for (const [name, reason] of Object.entries(syntheticExcluded)) {
  delete output.algorithms[name];
  output.rejected[name] = `[synthetic data] excluded: ${reason}`;
}
for (const r of results) {
  const a = r.attempts[0];
  delete output.algorithms[r.name]; delete output.rejected[r.name];
  if (r.reject) { if (keepRejected || merge) output.rejected[r.name] = (synthetic ? '[synthetic data] ' : '') + r.reject; continue; }
  output.algorithms[r.name] = {
    languages: ['CSharp', ...(fs.existsSync(path.join(pyDir, `${r.name}.py`)) ? ['Python'] : [])],
    algorithmStatus: a.status,
    dataPoints: -1, // the Launcher logs data points plus history points in one number; the harness skips -1
    algorithmHistoryDataPoints: -1,
    expectedStatistics: a.statistics,
    orders: a.orders,
    totalDataPoints: a.totalDataPoints,
    ...(r.partialData ? { partialData: a.failedDataRequests } : {}),
    ...(dataFolderRelative ? { dataFolder: dataFolderRelative, synthetic: true } : {}),
    // a hand-written note (for example why an algorithm has no TypeScript port) survives a rerun
    ...(previous.algorithms?.[r.name]?.note ? { note: previous.algorithms[r.name].note } : {}),
  };
}
output.algorithms = Object.fromEntries(Object.entries(output.algorithms).sort(([x], [y]) => x.localeCompare(y)));
output.rejected = Object.fromEntries(Object.entries(output.rejected).sort(([x], [y]) => x.localeCompare(y)));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(output, null, 1) + '\n');
console.error(`${Object.keys(output.algorithms).length} reference(s) written to ${path.relative(repoRoot, outFile)}, ${results.filter((r) => r.reject).length} rejected; runs kept in ${scratch}`);
