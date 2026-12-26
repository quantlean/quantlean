/**
 * C# in wasm against the TypeScript port on the same data, beyond the statistics (tests/regression/equivalence.mjs):
 * order events, orders, engine charts, profit/loss and data counters must match; log line counts and texts, order tags
 * and custom charts are reported in tests/.runs/equivalence/<Name>/equivalence.json (and log.diff).
 *
 *   QC_REGRESSION=all|Name1,Name2|/regex/   (default: every ported algorithm)
 *   QC_SHARD=i/n                            run the i-th of n deterministic parts of the selection (CI)
 *   waivers: tests/regression/equivalence-waivers.json { Name: { check: reason } } for checks that legitimately differ
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect } from 'vitest';
import { loadCatalog, runRegressionCase, formatProblems, loadKnownFailures, parityRoot, parityEntry, shardEntries, runsRoot, testsRoot } from './helpers.mjs';
import { compareRuns } from './equivalence.mjs';

const ported = fs.existsSync(parityRoot) ? fs.readdirSync(parityRoot).filter((name) => parityEntry(name)) : [];
const catalog = new Map(loadCatalog().map((e) => [e.name, e]));
const spec = process.env.QC_REGRESSION ?? 'all';
const matches = (name) => spec === 'all' || spec === 'smoke' || (spec.startsWith('/') ? new RegExp(spec.slice(1, spec.lastIndexOf('/'))).test(name) : spec.split(',').includes(name));
const entries = shardEntries(ported.filter(matches).map((name) => catalog.get(name)).filter(Boolean));
const known = loadKnownFailures().TypeScript ?? {};
const waiversFile = path.join(testsRoot, 'equivalence-waivers.json');
const waivers = fs.existsSync(waiversFile) ? JSON.parse(fs.readFileSync(waiversFile, 'utf8')) : {};

describe.concurrent(`C# / TypeScript equivalence (${entries.length})`, () => {
  for (const entry of entries) {
    const reason = entry.canRunLocally === false ? 'CanRunLocally is false in the C# definition' : known[entry.name];
    const t = reason ? test.skip : test;
    t(`Equivalence/${entry.name}${reason ? ` [known: ${reason}]` : ''}`, async () => {
      const root = path.join(runsRoot, 'equivalence', entry.name);
      const cs = await runRegressionCase(entry, { language: 'CSharp', outputDir: path.join(root, 'csharp') });
      expect(cs.problems, formatProblems(entry, cs)).toEqual([]);
      const ts = await runRegressionCase(entry, { language: 'TypeScript', outputDir: path.join(root, 'typescript') });
      expect(ts.problems, formatProblems(entry, ts)).toEqual([]);
      const { problems, info, logDiff } = compareRuns(entry.name, cs.outputDir, ts.outputDir, waivers[entry.name] ?? {}, { cs: cs.summary, ts: ts.summary });
      fs.writeFileSync(path.join(root, 'equivalence.json'), JSON.stringify({ name: entry.name, ok: problems.length === 0, problems, info }, null, 1));
      if (logDiff) fs.writeFileSync(path.join(root, 'log.diff'), logDiff);
      expect(problems, `${entry.name}: C# and TypeScript runs differ\n  ${problems.join('\n  ')}\n  output: ${root}`).toEqual([]);
    });
  }
});
