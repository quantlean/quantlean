/**
 * LEAN's own NUnit suites (Indicators, Securities, Orders, Data and the rest of lean/Lean.Node.Tests) run inside the wasm
 * runtime: the upstream expectations against the wasm build of the same code. scripts/nunit-suite.mjs runs one fixture per
 * process with a watchdog (the runtime has no threads: a test that waits on one never returns) and merges the outcomes;
 * this test compares them with tests/nunit/expectations.json:
 *   - every failure must be listed in knownFailures with its reason, and every listed failure must still fail (one that
 *     starts passing is removed from the file);
 *   - every hung method must be listed in knownHangs; a listed method that completes is removed;
 *   - the number of tests that ran must not fall below minimumTestCount (a fixture lost from the project is noticed).
 * QC_NUNIT_ONLY=<regex over fixture names> narrows the run; known failures and hangs outside the selection are then ignored.
 */
import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSuite } from '../../scripts/nunit-suite.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const expectations = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'nunit', 'expectations.json'), 'utf8'));

describe('LEAN NUnit suites in wasm', () => {
  test('every test passes except the known failures, and every known failure still fails', { timeout: 5 * 60 * 60 * 1000 }, async () => {
    const only = process.env.QC_NUNIT_ONLY || null;
    const lines = [];
    const r = await runSuite({ only, log: (s) => lines.push(s), out: path.join(repoRoot, 'tests', '.runs', 'nunit', 'results.json') });
    const { cases, hung } = r;
    expect(cases.length, `no test ran:\n${lines.slice(-20).join('\n')}`).toBeGreaterThan(0);
    if (!only) expect(cases.length, 'the suite shrank: fewer tests than expectations.json#minimumTestCount').toBeGreaterThanOrEqual(expectations.minimumTestCount);

    const selected = (fixture) => !only || new RegExp(only).test(fixture);
    const failed = new Map(cases.filter((c) => c.result === 'Failed').map((c) => [c.fullname, c.message]));
    const ran = new Set(cases.map((c) => c.fullname));
    const knownFailures = expectations.knownFailures ?? {};
    const knownHangs = expectations.knownHangs ?? {};
    const flaky = expectations.flaky ?? {}; // outcome depends on the wall clock: passes on one machine, fails on another
    const hungMethods = new Set(hung.map((h) => h.method));
    const problems = [];
    const unexpected = [...failed].filter(([name]) => !knownFailures[name] && !flaky[name]);
    if (unexpected.length) problems.push(`${unexpected.length} unexpected failure(s):\n${unexpected.map(([n, m]) => `  ${n}\n    ${m.split('\n')[0].slice(0, 300)}`).join('\n')}`);
    const recovered = Object.keys(knownFailures).filter((name) => ran.has(name) && !failed.has(name));
    if (recovered.length) problems.push(`${recovered.length} known failure(s) now pass, remove them from tests/nunit/expectations.json:\n${recovered.map((n) => `  ${n}`).join('\n')}`);
    const unexpectedHangs = hung.filter((h) => !knownHangs[h.method]);
    if (unexpectedHangs.length) problems.push(`${unexpectedHangs.length} unexpected hang(s) (the process was killed while the test ran):\n${unexpectedHangs.map((h) => `  ${h.method} (${h.test}): ${h.reason}`).join('\n')}`);
    const completedHangs = Object.keys(knownHangs).filter((m) => !hungMethods.has(m) && selected(m.slice(0, m.lastIndexOf('.'))) && [...ran].some((n) => n === m || n.startsWith(m + '(')));
    if (completedHangs.length) problems.push(`${completedHangs.length} known hang(s) now complete, remove them from tests/nunit/expectations.json:\n${completedHangs.map((m) => `  ${m}`).join('\n')}`);
    const summary = `${cases.length} tests in ${r.seconds}s, ${failed.size} failed (${[...failed].filter(([n]) => knownFailures[n]).length} known, ${[...failed].filter(([n]) => flaky[n]).length} flaky), ${cases.filter((c) => c.result === 'Skipped').length} skipped, ${hung.length} hung method(s)`;
    expect(problems, `${summary}\n${problems.join('\n')}`).toEqual([]);
    console.log(`nunit: ${summary}`);
  });
});
