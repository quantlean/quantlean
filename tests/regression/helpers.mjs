/**
 * Port of Tests/RegressionTests.cs + Tests/AlgorithmRunner.cs to JavaScript.
 *
 * A regression case is (algorithm, language). The expected values always come from the C# definition
 * (IRegressionAlgorithmDefinition): ExpectedStatistics, AlgorithmStatus, DataPoints, AlgorithmHistoryDataPoints.
 * The algorithm is run by the wasm engine in a worker thread and compared line by line (string equality),
 * exactly like AlgorithmRunner.AssertAlgorithmState.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';

export const testsRoot = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(testsRoot, '..', '..');
export const leanRoot = process.env.QUANTLEAN_ROOT ?? path.join(repoRoot, 'lean', 'upstream');
export const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(leanRoot, 'Data');
export const runsRoot = process.env.QC_RUNS_ROOT ?? path.join(repoRoot, 'tests', '.runs');
/** Shared download cache (remote custom data), stable across runs and independent of the working directory */
export const cacheDir = process.env.QC_CACHE_DIR ?? path.join(repoRoot, 'cache');

/**
 * Seed `<cacheDir>/remote-files` with the snapshots of the remote custom data files the regression algorithms download
 * (tests/regression/remote-files/manifest.json), each under the name LEAN derives from its URL (the MD5 of the URL without
 * the fragment, plus the path's extension), so the corpus runs without the network. A file already in the cache is kept.
 * @returns {number} the number of files written
 */
export function seedRemoteFiles(targetCacheDir = cacheDir) {
  const snapshotDir = path.join(testsRoot, 'remote-files');
  const manifest = JSON.parse(fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8'));
  const remoteFiles = path.join(targetCacheDir, 'remote-files');
  fs.mkdirSync(remoteFiles, { recursive: true });
  let written = 0;
  for (const [file, urls] of Object.entries(manifest.files)) {
    for (const url of urls) {
      const name = crypto.createHash('md5').update(url, 'utf8').digest('hex') + path.extname(new URL(url).pathname);
      const target = path.join(remoteFiles, name);
      if (fs.existsSync(target)) continue;
      fs.copyFileSync(path.join(snapshotDir, file), target);
      written++;
    }
  }
  return written;
}

/**
 * LEAN's regression tests run with the working directory at Tests/bin/<Configuration> and several algorithms rely on it:
 * FillForwardStrictEndTime*RegressionAlgorithm reads `../../TestData/<Name>.zip` and PersistentCustomDataUniverseRegressionAlgorithm
 * reads `../../../Tests/TestData/daily-stock-picker-backtest.csv`. The wasm file system (NODERAWFS) resolves relative paths against
 * process.cwd(), so the harness moves there too (vitest's default `forks` pool runs test files in child processes, where chdir is allowed).
 */
export const workingDir = path.join(leanRoot, 'Tests', 'bin', 'Debug');
export function enterLeanTestsWorkingDirectory() {
  if (typeof process.chdir !== 'function' || process.cwd() === workingDir) return;
  fs.mkdirSync(workingDir, { recursive: true });
  process.chdir(workingDir);
}

/** A fast, representative subset used by default (QC_REGRESSION=smoke) */
export const SMOKE = [
  'BasicTemplateAlgorithm', 'BasicTemplateFrameworkAlgorithm', 'BasicTemplateDailyAlgorithm', 'BasicTemplateOptionsAlgorithm',
  'BasicTemplateFuturesAlgorithm', 'BasicTemplateCryptoAlgorithm', 'BasicTemplateIndexAlgorithm', 'BasicTemplateForexAlgorithm',
  'IndicatorSuiteAlgorithm', 'ConsolidateRegressionAlgorithm', 'CoarseFineFundamentalRegressionAlgorithm', 'AddAlphaModelAlgorithm',
  'ScheduledEventsAlgorithm', 'WarmupAlgorithm', 'HistoryAlgorithm', 'CustomDataRegressionAlgorithm',
  'ParameterizedAlgorithm', 'BasicTemplateFuturesHistoryAlgorithm', 'UniverseSelectionRegressionAlgorithm', 'DividendAlgorithm',
];

/**
 * The regression definitions: catalog.json (the C# IRegressionAlgorithmDefinition metadata of Algorithm.CSharp) plus
 * native-reference.json (algorithms without a definition, whose expected statistics were computed by running the C#
 * algorithm in an unpatched native LEAN — scripts/native-reference.mjs; entries carry reference: 'native').
 */
export function loadCatalog() {
  const catalog = JSON.parse(fs.readFileSync(path.join(testsRoot, 'catalog.json'), 'utf8'));
  const nativeFile = path.join(testsRoot, 'native-reference.json');
  if (!fs.existsSync(nativeFile)) return catalog;
  const native = JSON.parse(fs.readFileSync(nativeFile, 'utf8'));
  const known = new Set(catalog.map((a) => a.name));
  for (const [name, def] of Object.entries(native.algorithms ?? {})) {
    if (known.has(name)) continue; // a definition written by LEAN's authors wins
    catalog.push({ name, fullName: `QuantConnect.Algorithm.CSharp.${name}`, canRunLocally: true, reference: 'native', ...def });
  }
  return catalog;
}

export function loadKnownFailures() {
  const file = path.join(testsRoot, 'known-failures.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/**
 * Resolves QC_REGRESSION into a list of catalog entries.
 *   smoke (default) | all | python (algorithms that also have a Python twin) | comma separated names | /regex/
 */
export function selectAlgorithms(spec = process.env.QC_REGRESSION ?? 'smoke', { language = 'CSharp' } = {}) {
  const catalog = loadCatalog().filter(a => !a.error && a.canRunLocally && a.languages.includes(language));
  const byName = new Map(catalog.map(a => [a.name, a]));
  if (spec === 'all') return catalog;
  if (spec === 'python') return catalog.filter(a => a.languages.includes('Python'));
  if (spec === 'smoke') return SMOKE.map(n => byName.get(n)).filter(Boolean);
  if (spec.startsWith('/') && spec.endsWith('/')) {
    const re = new RegExp(spec.slice(1, -1));
    return catalog.filter(a => re.test(a.name));
  }
  return spec.split(',').map(s => s.trim()).filter(Boolean).map(n => {
    const entry = byName.get(n);
    if (!entry) throw new Error(`unknown regression algorithm '${n}'`);
    return entry;
  });
}

/**
 * AlgorithmRunner.AssertAlgorithmState: returns the list of mismatches (empty when the run matches the definition)
 */
export function compareRun(entry, { summary, statistics }) {
  const problems = [];
  if (summary.status !== entry.algorithmStatus) {
    problems.push(`Algorithm state should be ${entry.algorithmStatus} and is: ${summary.status}`);
  }
  if (entry.algorithmStatus === 'Completed' && summary.hasRuntimeError) {
    problems.push('There was a runtime error running the algorithm');
  }
  if (!statistics) {
    problems.push('Algorithm statistics are null');
  } else {
    for (const [key, rawExpected] of Object.entries(entry.expectedStatistics)) {
      if (key === 'OrderListHash') continue; // computed by the C# harness from its own order log, not part of the result file
      // normalize -0 & 0, they are the same thing
      const expected = rawExpected === '-0' ? '0' : rawExpected;
      if (!(key in statistics)) { problems.push(`Missing key: ${key}`); continue; }
      const actual = statistics[key] === '-0' ? '0' : statistics[key];
      if (actual !== expected) problems.push(`${key}: expected '${expected}', got '${actual}'`);
    }
  }
  // Skip non-deterministic data points regression algorithms
  if (entry.dataPoints !== -1 && summary.dataPoints !== entry.dataPoints) {
    problems.push(`Failed on DataPoints: expected ${entry.dataPoints}, got ${summary.dataPoints}`);
  }
  if (entry.algorithmHistoryDataPoints !== -1 && summary.algorithmHistoryDataPoints !== entry.algorithmHistoryDataPoints) {
    problems.push(`Failed on AlgorithmHistoryDataPoints: expected ${entry.algorithmHistoryDataPoints}, got ${summary.algorithmHistoryDataPoints}`);
  }
  return problems;
}

/**
 * Runs one regression case. language 'CSharp' runs the compiled algorithm from QuantConnect.Algorithm.CSharp;
 * 'TypeScript' runs tests/parity/<name>/main.ts through the JS bridge (expected statistics are the C# ones).
 */
export const parityRoot = path.join(repoRoot, 'tests', 'parity');

/** Path of the TypeScript port of an algorithm, or null when it has not been ported yet */
export function parityEntry(name) {
  const entry = path.join(parityRoot, name, 'main.ts');
  return fs.existsSync(entry) ? entry : null;
}

export async function runRegressionCase(entry, { language = 'CSharp', timeoutMs = 25 * 60 * 1000, algorithmLocation, outputDir: outputDirOverride, parameters: extraParameters, tsEntry } = {}) {
  const outputDir = outputDirOverride ?? path.join(runsRoot, language.toLowerCase(), entry.name);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });

  // mirrors AlgorithmRunner.RunLocalBacktest configuration
  const overrides = {
    'algorithm-language': language === 'TypeScript' ? 'CSharp' : language,
    'result-handler': 'QuantConnect.Node.Testing.RegressionResultHandler',
    'data-monitor': 'QuantConnect.Node.Testing.NullDataMonitor',
    'fundamental-data-provider': 'QuantConnect.Node.Testing.TestFundamentalDataProvider',
    'regression-test': true,
    'debug-mode': true,
    ...(entry.customConfigurations ?? {}),
  };
  // Launcher/config.json ships sample parameters ("ema-fast": 10, "ema-slow": 20) which ParameterizedAlgorithm relies on
  const parameters = { 'ema-fast': 10, 'ema-slow': 20, ...(extraParameters ?? {}) };
  // a native-reference entry computed on generated data names its folder (relative to the repository)
  const entryDataFolder = entry.dataFolder ? path.join(repoRoot, entry.dataFolder) : dataFolder;
  seedRemoteFiles(cacheDir);
  const config = buildEngineConfig({ dataFolder: entryDataFolder, outputDir, cacheDir, algorithmTypeName: entry.name, algorithmLocation, parameters, overrides });
  enterLeanTestsWorkingDirectory();

  const log = [];
  const packets = [];
  const t0 = Date.now();
  let run;
  try {
    const algorithm = language === 'TypeScript' ? { entry: tsEntry ?? parityEntry(entry.name) ?? (() => { throw new Error(`no TypeScript port: tests/parity/${entry.name}/main.ts`); })() } : undefined;
    run = await runBacktest({
      config,
      timeoutMs,
      algorithm,
      onLog: (level, message) => log.push(`${level}: ${message}`),
      onPacket: (type, packet) => { if (type !== 'BacktestResult') packets.push({ type, packet }); },
    });
  } catch (e) {
    run = { summary: { status: 'Crashed', hasRuntimeError: true, dataPoints: -2, algorithmHistoryDataPoints: -2 }, statistics: null, error: e };
    log.push(`crash: ${e.message}\n${e.managedStack ?? e.stack ?? ''}`);
  }
  const elapsedMs = Date.now() - t0;
  fs.writeFileSync(path.join(outputDir, 'engine.log'), log.join('\n'));
  fs.writeFileSync(path.join(outputDir, 'packets.json'), JSON.stringify(packets, null, 1));
  const problems = compareRun(entry, run);
  fs.writeFileSync(path.join(outputDir, 'verdict.json'), JSON.stringify({ name: entry.name, language, ok: problems.length === 0, elapsedMs, problems, summary: run.summary }, null, 1));
  return { ...run, problems, elapsedMs, outputDir, log };
}

export function formatProblems(entry, result) {
  const tail = result.log.filter(l => /error|exception|runtime/i.test(l)).slice(-8).map(l => '    ' + l.slice(0, 400)).join('\n');
  return `${entry.name}: ${result.problems.length} mismatch(es) in ${result.elapsedMs} ms\n  ${result.problems.join('\n  ')}\n  output: ${result.outputDir}${tail ? '\n  log excerpt:\n' + tail : ''}`;
}

/**
 * QC_SHARD=i/n splits a selection into n deterministic parts (sorted by name, round robin) so that CI can run the whole
 * corpus as n parallel jobs; every algorithm lands in exactly one shard. Without QC_SHARD the selection is returned as is.
 */
export function shardEntries(entries, spec = process.env.QC_SHARD) {
  if (!spec) return entries;
  const m = /^(\d+)\/(\d+)$/.exec(spec.trim());
  if (!m) throw new Error(`QC_SHARD must look like 2/6, got '${spec}'`);
  const [index, total] = [Number(m[1]), Number(m[2])];
  if (total < 1 || index < 1 || index > total) throw new Error(`QC_SHARD out of range: '${spec}'`);
  return [...entries].sort((a, b) => a.name.localeCompare(b.name)).filter((_, i) => i % total === index - 1);
}
