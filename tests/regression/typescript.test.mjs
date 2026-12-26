/**
 * TypeScript ports of the Python regression algorithms (tests/parity/<Name>/main.ts) executed through the JS ↔ C# bridge.
 * Equivalent of Tests/RegressionTests.cs for Language.Python: the TS port must reproduce the C# ExpectedStatistics.
 *
 *   QC_REGRESSION=all|Name1,Name2|/regex/   (default: every ported algorithm)
 *   QC_JOBS=N                               parallel engine workers
 *   QC_SHARD=i/n                            run the i-th of n deterministic parts of the selection (CI)
 *   QC_INCLUDE_KNOWN=1                      also run algorithms listed in known-failures.json
 */
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { loadCatalog, runRegressionCase, formatProblems, loadKnownFailures, parityRoot, parityEntry, shardEntries } from './helpers.mjs';

const ported = fs.existsSync(parityRoot) ? fs.readdirSync(parityRoot).filter((name) => parityEntry(name)) : [];
const catalog = new Map(loadCatalog().map((e) => [e.name, e]));
const spec = process.env.QC_REGRESSION ?? 'all';
const matches = (name) => spec === 'all' || spec === 'smoke' || (spec.startsWith('/') ? new RegExp(spec.slice(1, spec.lastIndexOf('/'))).test(name) : spec.split(',').includes(name));
const entries = shardEntries(ported.filter(matches).map((name) => {
  const entry = catalog.get(name);
  if (!entry) throw new Error(`tests/parity/${name} has no regression definition in the catalog`);
  return entry;
}));
const known = loadKnownFailures().TypeScript ?? {};
const includeKnown = process.env.QC_INCLUDE_KNOWN === '1';

describe.concurrent(`TypeScript parity algorithms (${entries.length})`, () => {
  for (const entry of entries) {
    // like the C# harness (RegressionTests + AlgorithmRunner), definitions with CanRunLocally == false are not run: their data is not in the repository
    const reason = entry.canRunLocally === false ? 'CanRunLocally is false in the C# definition' : known[entry.name];
    const t = reason && !(includeKnown && entry.canRunLocally !== false) ? test.skip : test;
    t(`TypeScript/${entry.name}${entry.reference === 'native' ? ' [native reference]' : ''}${reason ? ` [known: ${reason}]` : ''}`, async () => {
      const result = await runRegressionCase(entry, { language: 'TypeScript' });
      expect(result.problems, formatProblems(entry, result)).toEqual([]);
    });
  }
});
