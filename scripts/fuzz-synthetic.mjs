// Differential fuzz: native LEAN vs the wasm engine vs the TypeScript port on generated data.
//
// One probe algorithm (tests/fuzz/FuzzProbeAlgorithm.cs and its port FuzzProbeAlgorithm.ts) runs on data from LEAN's own
// RandomDataGenerator under parameters that vary what the three engines must agree on: the seed and density of the data,
// the resolution (minute, hour, daily), one or several symbols, equities with splits and dividends, forex and crypto
// (quote bars, other exchange hours), and date ranges across the US daylight saving changes, a year end and a leap day.
// The reference is the unpatched LEAN running natively (scripts/native-reference.mjs --prepare); tests/fuzz/fuzz.test.mjs
// then runs the wasm C# and the TypeScript port on the same files and compares every statistic and the probe's counters.
//
//   node scripts/fuzz-synthetic.mjs --cases 12 --seed 2026       # write tests/fuzz/cases.json (deterministic from the seed)
//   node scripts/fuzz-synthetic.mjs --generate                    # data for every case into tests/fuzz/data (markers skip what exists)
//   node scripts/fuzz-synthetic.mjs --reference                   # native runs of the probe → tests/fuzz/references.json
//   options: --lean DIR (.cache/lean-clean) --runs N (2) --jobs N (2) --only id1,id2
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateSyntheticData } from './lib/synthetic-data.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const caseCount = opt('--cases', null);
const masterSeed = Number(opt('--seed', '2026'));
const generate = flag('--generate');
const reference = flag('--reference');
const leanDir = path.resolve(opt('--lean', path.join(repoRoot, '.cache', 'lean-clean')));
const runs = Number(opt('--runs', '2'));
const jobs = Number(opt('--jobs', '2'));
const only = opt('--only', null)?.split(',');
if (args.length) throw new Error(`unknown arguments: ${args.join(' ')}`);

const fuzzDir = path.join(repoRoot, 'tests', 'fuzz');
const casesFile = path.join(fuzzDir, 'cases.json');
const referencesFile = path.join(fuzzDir, 'references.json');
const dataFolderRelative = 'tests/fuzz/data';
const dataFolder = path.join(repoRoot, dataFolderRelative);
const dotnet = process.env.DOTNET || 'dotnet';
const probeSource = path.join(fuzzDir, 'FuzzProbeAlgorithm.cs');

// ------------------------------------------------------------------------------------------------------------ cases

/** mulberry32: a small deterministic PRNG, so the case list is a pure function of the seed */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
const yyyymmdd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

// the clock events the engines must agree on: the US daylight saving changes, a year end, a leap day, a plain stretch
const ANCHORS = [
  { name: 'spring-dst', date: '2013-03-10' },
  { name: 'fall-dst', date: '2013-11-03' },
  { name: 'year-end', date: '2013-12-31' },
  { name: 'leap-day', date: '2016-02-29' },
  { name: 'plain', date: '2014-06-15' },
];
// window length (days) around the anchor per resolution: enough bars for the 20-bar indicators and a few trades
const WINDOW = { Minute: 18, Hour: 60, Daily: 420 };
// pairs against the account currency only: a cross pair (EURGBP) makes LEAN subscribe the conversion pairs (GBPUSD, EURUSD) the
// generator did not write, and the same happens for the crypto pairs listed after XRPUSD in Coinbase's symbol properties
// (ADAUSD, LINKUSD request daily data of their own); such a case would only be rejected by --reference
const FOREX = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF'];
const CRYPTO = ['BTCUSD', 'ETHUSD', 'LTCUSD', 'BCHUSD', 'XRPUSD'];

function makeCases(count, seed) {
  const rnd = prng(seed);
  const cases = [];
  let forexNext = 0; let cryptoNext = 0;
  for (let i = 0; i < count; i++) {
    const securityType = ['Equity', 'Equity', 'Forex', 'Crypto'][i % 4];
    const resolution = pick(rnd, ['Minute', 'Hour', 'Daily']);
    const anchor = ANCHORS[i % ANCHORS.length];
    const half = Math.floor(WINDOW[resolution] / 2);
    const start = addDays(new Date(`${anchor.date}T00:00:00Z`), -half);
    const end = addDays(new Date(`${anchor.date}T00:00:00Z`), half);
    const symbolCount = 1 + Math.floor(rnd() * 3);
    let tickers;
    if (securityType === 'Equity') tickers = Array.from({ length: symbolCount }, (_, j) => `FZ${String.fromCharCode(65 + i)}${String.fromCharCode(65 + j)}`);
    else if (securityType === 'Forex') tickers = Array.from({ length: symbolCount }, () => FOREX[forexNext++ % FOREX.length]);
    else tickers = Array.from({ length: symbolCount }, () => CRYPTO[cryptoNext++ % CRYPTO.length]);
    const market = { Equity: 'usa', Forex: 'oanda', Crypto: 'coinbase' }[securityType];
    const dataDensity = pick(rnd, ['Dense', 'Dense', 'Sparse', 'VerySparse']);
    const job = {
      id: `${String(i + 1).padStart(2, '0')}-${securityType.toLowerCase()}-${resolution.toLowerCase()}-${anchor.name}`,
      seed: seed * 1000 + i,
      securityType, market, tickers, resolution, dataDensity,
      // the generator's own data window: a margin before the start for the warm-up and history requests
      start: yyyymmdd(addDays(start, -Math.ceil(WINDOW[resolution] * 0.6))),
      end: yyyymmdd(addDays(end, 3)),
      includeCoarse: false,
      ipoPercentage: 0,
      renamePercentage: 0,
      splitsPercentage: securityType === 'Equity' ? pick(rnd, [0, 50, 100]) : 0,
      dividendsPercentage: securityType === 'Equity' ? pick(rnd, [0, 50, 100]) : 0,
    };
    cases.push(withParameters(job, start, end));
  }
  // the random windows are short (weeks) and the generator spreads a symbol's splits and dividends over its whole life, so
  // two fixed long daily equity cases with every symbol split and paying make sure corporate actions happen inside a window
  for (const [i, anchor] of [['2013-01-02', '2014-12-30'], ['2015-01-05', '2016-12-29']].entries()) {
    const start = new Date(`${anchor[0]}T00:00:00Z`); const end = new Date(`${anchor[1]}T00:00:00Z`);
    const tickers = ['FZXA', 'FZXB'].map((t) => t + String.fromCharCode(65 + i));
    cases.push(withParameters({
      id: `${String(count + i + 1).padStart(2, '0')}-equity-daily-corporate-actions`, seed: seed * 1000 + count + i,
      securityType: 'Equity', market: 'usa', tickers, resolution: 'Daily', dataDensity: 'Dense',
      start: yyyymmdd(addDays(start, -120)), end: yyyymmdd(addDays(end, 3)),
      includeCoarse: false, ipoPercentage: 0, renamePercentage: 0, splitsPercentage: 100, dividendsPercentage: 100,
    }, start, end));
  }
  return cases;
}

/** the probe's parameters: the backtest window inside the generated data */
function withParameters(job, start, end) {
  return {
    ...job,
    parameters: {
      'fuzz-start': yyyymmdd(start), 'fuzz-end': yyyymmdd(end), 'fuzz-tickers': job.tickers.join(','),
      'fuzz-resolution': job.resolution, 'fuzz-security-type': job.securityType, 'fuzz-market': job.market,
    },
  };
}

if (caseCount !== null) {
  const cases = makeCases(Number(caseCount), masterSeed);
  const spec = {
    _comment: `generated by scripts/fuzz-synthetic.mjs --cases ${caseCount} --seed ${masterSeed}; edit the seed or the count, not the cases`,
    folder: dataFolderRelative,
    seed: masterSeed,
    // LEAN reads these from the data folder at start-up; the generator does not write them
    auxiliary: ['market-hours/market-hours.json', 'symbol-properties/symbol-properties-database.csv', 'alternative/interest-rate/usa/interest-rate.csv'],
    cases,
  };
  fs.mkdirSync(fuzzDir, { recursive: true });
  fs.writeFileSync(casesFile, JSON.stringify(spec, null, 1) + '\n');
  console.error(`${cases.length} case(s) written to ${path.relative(repoRoot, casesFile)}`);
}

// ------------------------------------------------------------------------------------------------- data and references

if (!generate && !reference) process.exit(0);
const spec = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
const selected = spec.cases.filter((c) => !only || only.includes(c.id));
const launcherDir = path.join(leanDir, 'Launcher', 'bin', 'Release');
if (!fs.existsSync(path.join(launcherDir, 'QuantConnect.Lean.Launcher.dll'))) throw new Error(`${launcherDir} has no built Launcher: run scripts/native-reference.mjs --prepare first`);
const leanCommit = execFileSync('git', ['-C', leanDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

if (generate) {
  // LEAN subscribes the benchmark security at hour resolution whatever the algorithm's resolution is (SecurityService
  // .CreateBenchmarkSecurity), so a case at another resolution also gets hour data for its first ticker: generated first,
  // without corporate actions, so the map and factor files of the case's own job are the ones that stay
  const jobs_ = selected.flatMap(({ parameters, ...job }) => job.resolution === 'Hour' ? [job] : [
    { ...job, id: `${job.id}-benchmark`, seed: job.seed + 500, tickers: [job.tickers[0]], resolution: 'Hour', splitsPercentage: 0, dividendsPercentage: 0 },
    job,
  ]);
  generateSyntheticData({ leanDir, dotnet, dataFolder, leanCommit, spec: { auxiliary: spec.auxiliary, seed: spec.seed, jobs: jobs_ } });
}

if (reference) {
  // the probe is compiled into the clean checkout's Algorithm.CSharp for the native run, then removed again so the
  // checkout stays clean for scripts/native-reference.mjs; the built Launcher keeps the type until the next --prepare
  if (execFileSync('git', ['-C', leanDir, 'status', '--short'], { encoding: 'utf8' }).trim()) throw new Error(`${leanDir} has local changes; the reference must come from the unpatched LEAN`);
  const probeTarget = path.join(leanDir, 'Algorithm.CSharp', 'Fuzz', 'FuzzProbeAlgorithm.cs');
  fs.mkdirSync(path.dirname(probeTarget), { recursive: true });
  fs.copyFileSync(probeSource, probeTarget);
  try {
    console.error('building the Launcher with the probe');
    execFileSync(dotnet, ['build', 'Launcher/QuantConnect.Lean.Launcher.csproj', '-c', 'Release', '-nologo', '-v', 'q'], { cwd: leanDir, stdio: 'inherit' });
  } finally {
    fs.rmSync(path.dirname(probeTarget), { recursive: true, force: true });
  }

  // the Launcher's config.json is JSON with comments and trailing commas (Newtonsoft reads it); the probe's parameters
  // are an object in it, which the command line cannot carry, so each run gets its own copy with the parameters set
  const stripJsonc = (text) => {
    let out = ''; let inString = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inString) { out += ch; if (ch === '\\') out += text[++i]; else if (ch === '"') inString = false; continue; }
      if (ch === '"') { inString = true; out += ch; continue; }
      if (ch === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
      if (ch === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2) + 1; continue; }
      out += ch;
    }
    return out.replace(/,(\s*[}\]])/g, '$1');
  };
  const launcherConfig = JSON.parse(stripJsonc(fs.readFileSync(path.join(launcherDir, 'config.json'), 'utf8')));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-fuzz-'));
  const runOnce = (c, resultsDir) => new Promise((resolve) => {
    fs.mkdirSync(resultsDir, { recursive: true });
    const configFile = path.join(resultsDir, 'config.json');
    fs.writeFileSync(configFile, JSON.stringify({ ...launcherConfig, parameters: c.parameters }, null, 1));
    const child = spawn(dotnet, ['QuantConnect.Lean.Launcher.dll', '--config', configFile,
      '--algorithm-type-name', 'FuzzProbeAlgorithm', '--algorithm-location', 'QuantConnect.Algorithm.CSharp.dll',
      '--data-folder', dataFolder, '--results-destination-folder', resultsDir, '--close-automatically', 'true'],
    { cwd: launcherDir, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60 * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(resultsDir, 'stdout.log'), out);
      const resultFile = path.join(resultsDir, 'FuzzProbeAlgorithm.json');
      const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : null;
      const benign = (request) => /_openinterest/.test(request)
        && !fs.existsSync(path.join(dataFolder, request.replace('_openinterest', '_trade'))) && !fs.existsSync(path.join(dataFolder, request.replace('_openinterest', '_quote')));
      const failed = fs.readdirSync(resultsDir).filter((f) => f.startsWith('failed-data-requests'))
        .reduce((n, f) => n + fs.readFileSync(path.join(resultsDir, f), 'utf8').split('\n').filter((l) => l && !benign(l)).length, 0);
      resolve({
        code,
        stoppedEarly: /Portfolio value is less than or equal to zero, stopping algorithm/.test(out),
        status: result?.state?.Status ?? 'NoResult',
        runtimeError: result?.state?.RuntimeError || (result ? '' : out.split('\n').filter((l) => /ERROR|Exception/.test(l)).slice(-2).join(' | ')),
        statistics: result?.statistics ?? null,
        runtimeStatistics: result?.runtimeStatistics ?? null,
        orders: result ? Object.keys(result.orders ?? {}).length : 0,
        failedDataRequests: failed,
      });
    });
  });

  const previous = fs.existsSync(referencesFile) ? JSON.parse(fs.readFileSync(referencesFile, 'utf8')) : { cases: {}, rejected: {} };
  const output = { lean: leanCommit, generatedAt: new Date().toISOString(), runs, cases: { ...previous.cases }, rejected: { ...previous.rejected } };
  let next = 0;
  const worker = async () => {
    while (next < selected.length) {
      const c = selected[next++];
      const started = Date.now();
      const attempts = [];
      for (let i = 0; i < runs; i++) attempts.push(await runOnce(c, path.join(scratch, c.id, String(i + 1))));
      const first = attempts[0];
      const identical = attempts.every((a) => JSON.stringify([a.statistics, a.runtimeStatistics]) === JSON.stringify([first.statistics, first.runtimeStatistics]) && a.status === first.status);
      let reject = null;
      if (first.status !== 'Completed') reject = `status ${first.status}${first.runtimeError ? `: ${first.runtimeError.slice(0, 300)}` : ''}`;
      else if (first.runtimeError) reject = `runtime error: ${first.runtimeError.slice(0, 300)}`;
      else if (!first.statistics || !first.runtimeStatistics) reject = 'no statistics';
      else if (!identical) reject = `statistics differ between ${runs} runs`;
      else if (first.stoppedEarly) reject = 'the engine stopped the algorithm early: portfolio value fell to zero on the generated prices';
      else if (first.failedDataRequests > 0) reject = `${first.failedDataRequests} data request(s) failed: the generator did not write what the probe asks for`;
      else if (Number(first.runtimeStatistics['fuzz-bars']) === 0) reject = 'the probe saw no bars';
      delete output.cases[c.id]; delete output.rejected[c.id];
      if (reject) output.rejected[c.id] = reject;
      else output.cases[c.id] = { parameters: c.parameters, dataFolder: dataFolderRelative, statistics: first.statistics, runtimeStatistics: first.runtimeStatistics, orders: first.orders };
      console.error(`${reject ? 'reject' : 'ok    '} ${c.id} (${((Date.now() - started) / 1000).toFixed(0)}s, ${first.orders} orders, bars ${first.runtimeStatistics?.['fuzz-bars']}, splits ${first.runtimeStatistics?.['fuzz-splits']}, dividends ${first.runtimeStatistics?.['fuzz-dividends']}, utc hours ${first.runtimeStatistics?.['fuzz-scheduled-utc-hours']})${reject ? `: ${reject}` : ''}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, selected.length) }, worker));
  const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => x.localeCompare(y)));
  output.cases = sortKeys(output.cases); output.rejected = sortKeys(output.rejected);
  fs.writeFileSync(referencesFile, JSON.stringify(output, null, 1) + '\n');
  console.error(`${Object.keys(output.cases).length} reference(s) written to ${path.relative(repoRoot, referencesFile)}, ${Object.keys(output.rejected).length} rejected; runs kept in ${scratch}`);
}
