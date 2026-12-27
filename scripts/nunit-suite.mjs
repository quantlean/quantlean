#!/usr/bin/env node
/**
 * Runs LEAN's NUnit suites in the wasm runtime one fixture per process, several processes at a time, with a watchdog:
 * the runtime has no threads, so a test that waits on one never returns. A fixture whose progress stops for --watchdog
 * seconds (or for the test's own allowance from expectations.json "slowTests": the market hours database tests take minutes)
 * seconds is killed, the test that was running is recorded as hung, and the fixture runs again without that method,
 * until it completes. Everything is merged into one JSON (--out) that tests/nunit/nunit.test.mjs compares with
 * tests/nunit/expectations.json.
 *
 *   node scripts/nunit-suite.mjs [--publish] [--jobs N] [--watchdog SECONDS (default 300)] [--only REGEX] [--out FILE]
 *
 * Output: { cases: [{ fullname, result, message, duration }], hung: [{ method, test, fixture }], fixtures, seconds }.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseExplore, parseResults, methodOf } from './lib/nunit-results.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runner = path.join(repoRoot, 'scripts', 'run-nunit.mjs');
const runDir = path.join(repoRoot, 'tests', '.runs', 'nunit');

export async function runSuite({ publish = false, jobs = Math.max(1, Math.min(4, os.availableParallelism?.() ?? os.cpus().length)), watchdog = 300, slow = defaultSlowTests(), fixtureTimeout = 40 * 60, only = null, out = path.join(runDir, 'results.json'), log = (s) => process.stdout.write(s + '\n') } = {}) {
  fs.mkdirSync(runDir, { recursive: true });
  const started = Date.now();
  const exploreFile = path.join(runDir, 'explore.xml');
  const explore = spawnSync(process.execPath, [runner, ...(publish ? ['--publish'] : []), '--explore', exploreFile], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' } });
  if (explore.status !== 0 || !fs.existsSync(exploreFile)) throw new Error(`exploring the test tree failed (exit ${explore.status}):\n${`${explore.stdout}\n${explore.stderr}`.split('\n').filter((l) => !l.startsWith('var e=')).slice(-40).join('\n')}`);
  let fixtures = [...parseExplore(fs.readFileSync(exploreFile, 'utf8'))];
  if (only) fixtures = fixtures.filter(([name]) => new RegExp(only).test(name));
  const total = fixtures.reduce((n, [, cases]) => n + cases.length, 0);
  log(`nunit-suite: ${fixtures.length} fixtures, ${total} tests, ${jobs} at a time, watchdog ${watchdog}s`);

  const cases = [];
  const hung = [];
  const fixtureDir = path.join(runDir, 'fixtures');
  fs.rmSync(fixtureDir, { recursive: true, force: true });
  fs.mkdirSync(fixtureDir, { recursive: true });
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < fixtures.length) {
      const [fixture, expected] = fixtures[next++];
      const excluded = [];
      // only the last attempt counts: it ran every test of the fixture except the methods that hung before (test names
      // are not unique, several cases of a parameterized test can print the same, so outcomes are not merged by name)
      let fixtureCases = [];
      for (let attempt = 0; attempt < 12; attempt++) {
        const r = await runFixture(fixture, excluded, attempt);
        fixtureCases = r.cases;
        if (!r.hungTest) break;
        const method = methodOf(r.hungTest, fixture);
        hung.push({ fixture, method: `${fixture}.${method}`, test: r.hungTest, reason: r.reason });
        excluded.push(method);
        // the tests of that method are gone from the run; the rest of the fixture gets another process
      }
      cases.push(...fixtureCases);
      done++;
      const ran = cases.length;
      log(`nunit-suite: [${done}/${fixtures.length}] ${fixture} (${expected.length} tests; ${ran} run so far, ${hung.length} hung)`);
    }
  };

  const runFixture = (fixture, excluded, attempt) => new Promise((resolve) => {
    const safe = fixture.replace(/[^A-Za-z0-9_.]/g, '_');
    const resultFile = path.join(fixtureDir, `${safe}.${attempt}.xml`);
    const progressFile = path.join(fixtureDir, `${safe}.${attempt}.progress`);
    const where = [`class == ${fixture}`, 'test !~ /Python/', ...excluded.map((m) => `method != ${m}`)].join(' && ');
    // stdout and stderr go to a file, not a pipe: a long error listing into a pipe nobody drains in time blocks the
    // runtime's synchronous writes (and the file is what to read when an attempt ends badly)
    const logFile = path.join(fixtureDir, `${safe}.${attempt}.log`);
    const logFd = fs.openSync(logFile, 'w');
    const child = spawn(process.execPath, [runner, '--where', where, '--result', resultFile, '--progress', progressFile], { cwd: repoRoot, env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' }, stdio: ['ignore', logFd, logFd] });
    fs.closeSync(logFd);
    const outputTail = (lines) => { try { return fs.readFileSync(logFile, 'utf8').split('\n').filter((l) => !l.startsWith('var e=')).slice(-lines).join('\n'); } catch { return ''; } };
    const begun = Date.now();
    let lastProgress = Date.now();
    let lastSize = -1;
    let limit = watchdog;
    let killed = null;
    const timer = setInterval(() => {
      const size = fs.existsSync(progressFile) ? fs.statSync(progressFile).size : -1;
      if (size !== lastSize) {
        lastSize = size;
        lastProgress = Date.now();
        // a test known to take minutes (the market hours database tests walk every symbol) gets its own allowance; a
        // test that genuinely never returns is still caught at the default
        const running = size > 0 ? fs.readFileSync(progressFile, 'utf8').trimEnd().split('\n').reverse().find((l) => !l.startsWith('  ')) : null;
        limit = (running && slow[running]) || watchdog;
      }
      if (Date.now() - lastProgress > limit * 1000) { killed = `no progress for ${limit}s`; child.kill('SIGKILL'); }
      else if (Date.now() - begun > fixtureTimeout * 1000) { killed = `the fixture ran for more than ${fixtureTimeout}s`; child.kill('SIGKILL'); }
    }, 2000);
    child.on('exit', (code) => {
      clearInterval(timer);
      const progress = fs.existsSync(progressFile) ? fs.readFileSync(progressFile, 'utf8').trimEnd().split('\n') : [];
      const parsed = fs.existsSync(resultFile) ? parseResults(fs.readFileSync(resultFile, 'utf8')) : [];
      if (parsed.length === 0 && !killed && code !== 0 && progress.length === 0) {
        // the process died before any test (a crash in the fixture's setup, or in the runtime): one synthetic failure
        return resolve({ cases: [{ fullname: fixture, result: 'Failed', message: `the process of the fixture exited with code ${code} before running a test:\n${outputTail(15)}`, duration: 0 }], hungTest: null });
      }
      if (parsed.length === 0 && progress.length > 0) {
        const lastLine = progress[progress.length - 1];
        const lastStarted = [...progress].reverse().find((l) => !l.startsWith('  '));
        if (killed || !lastLine.startsWith('  ')) {
          // the last started test is the one that never returned (or crashed the process); the tests that finished
          // before it are in the progress file, not in a result file: record them from there
          const reason = killed ?? `the process exited with code ${code} while the test was running`;
          return resolve({ cases: progressCases(progress), hungTest: lastStarted, reason });
        }
        // every test finished, yet no result file: the process ended between the last test and the write (its log says)
        log(`nunit-suite: ${fixture}: no result file although every test finished (exit code ${code}); outcomes taken from the progress file; the end of ${logFile}:\n${outputTail(8)}`);
        return resolve({ cases: progressCases(progress), hungTest: null });
      }
      resolve({ cases: parsed, hungTest: null });
    });
  });

  await Promise.all(Array.from({ length: Math.min(jobs, fixtures.length) }, worker));
  const seconds = Math.round((Date.now() - started) / 1000);
  const result = { fixtures: fixtures.length, expectedTests: total, seconds, cases, hung };
  fs.writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  const counts = {};
  for (const c of cases) counts[c.result] = (counts[c.result] ?? 0) + 1;
  log(`nunit-suite: ${cases.length} tests in ${seconds}s: ${Object.entries(counts).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')}; ${hung.length} hung method(s); results in ${out}`);
  return result;
}

/** tests/nunit/expectations.json "slowTests": full test name -> seconds the watchdog allows that test */
function defaultSlowTests() {
  try { return JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'nunit', 'expectations.json'), 'utf8')).slowTests ?? {}; } catch { return {}; }
}

/** the outcomes recorded in a progress file ("name" line followed by "  Status 0.123s") */
function progressCases(lines) {
  const cases = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].startsWith('  ')) continue;
    const m = /^ {2}(\w+) ([\d.]+)s$/.exec(lines[i + 1]);
    if (m) cases.push({ fullname: lines[i], result: m[1], message: '(outcome from the progress file: the process of the fixture ended before writing its result file)', duration: Number(m[2]) });
  }
  return cases;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--publish') opt.publish = true;
    else if (a === '--jobs') opt.jobs = Number(argv[++i]);
    else if (a === '--watchdog') opt.watchdog = Number(argv[++i]);
    else if (a === '--only') opt.only = argv[++i];
    else if (a === '--out') opt.out = path.resolve(argv[++i]);
    else { console.error(`unknown argument ${a}`); process.exit(2); }
  }
  runSuite(opt).then((r) => process.exit(r.cases.some((c) => c.result === 'Failed') || r.hung.length ? 1 : 0), (e) => { console.error(e.message); process.exit(2); });
}
