/**
 * C# regression algorithms (Algorithm.CSharp/*.cs) executed by the wasm engine under Node.
 * Equivalent of Tests/RegressionTests.cs for Language.CSharp: proves the engine port itself is faithful.
 *
 *   QC_REGRESSION=smoke|all|python|Name1,Name2|/regex/   (default smoke)
 *   QC_JOBS=N                                             parallel engine workers
 *   QC_SHARD=i/n                                          run the i-th of n deterministic parts of the selection (CI)
 *   QC_INCLUDE_KNOWN=1                                    also run algorithms listed in known-failures.json
 */
import { describe, test, expect } from 'vitest';
import { selectAlgorithms, runRegressionCase, formatProblems, loadKnownFailures, shardEntries } from './helpers.mjs';

const entries = shardEntries(selectAlgorithms(undefined, { language: 'CSharp' }));
const known = loadKnownFailures().CSharp ?? {};
const includeKnown = process.env.QC_INCLUDE_KNOWN === '1';

describe.concurrent(`C# regression algorithms (${entries.length})`, () => {
  for (const entry of entries) {
    const reason = known[entry.name];
    const t = reason && !includeKnown ? test.skip : test;
    t(`CSharp/${entry.name}${entry.reference === 'native' ? ' [native reference]' : ''}${reason ? ` [known: ${reason}]` : ''}`, async () => {
      const result = await runRegressionCase(entry, { language: 'CSharp' });
      expect(result.problems, formatProblems(entry, result)).toEqual([]);
    });
  }
});
