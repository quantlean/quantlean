/**
 * Differential fuzz (scripts/fuzz-synthetic.mjs): for every case of tests/fuzz/references.json the probe algorithm runs in
 * the wasm engine as C# and as its TypeScript port on the generated data of tests/fuzz/data, and both must reproduce the
 * statistics and the probe's counters (runtime statistics) of the unpatched native LEAN run; the two wasm runs must also
 * agree with each other on orders, order events, charts and logs (tests/regression/equivalence.mjs).
 *   QC_FUZZ=id1,id2  only these cases (default: all)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runRegressionCase, formatProblems, runsRoot } from '../regression/helpers.mjs';
import { compareRuns } from '../regression/equivalence.mjs';

const fuzzDir = path.dirname(fileURLToPath(import.meta.url));
const references = JSON.parse(fs.readFileSync(path.join(fuzzDir, 'references.json'), 'utf8'));
const only = process.env.QC_FUZZ ? new Set(process.env.QC_FUZZ.split(',').map((s) => s.trim())) : null;
const cases = Object.entries(references.cases).filter(([id]) => !only || only.has(id));
const tsEntry = path.join(fuzzDir, 'FuzzProbeAlgorithm.ts');

// the counters the probe writes: the part of the runtime statistics that is the probe's, compared as a block
const probeKeys = (stats) => Object.fromEntries(Object.entries(stats ?? {}).filter(([k]) => k.startsWith('fuzz-')));

describe('differential fuzz: native LEAN vs wasm C# vs TypeScript on generated data', () => {
  test('there are cases', () => { expect(cases.length).toBeGreaterThan(0); });
  for (const [id, ref] of cases) {
    test.concurrent(`Fuzz/${id}`, async () => {
      const entry = { name: 'FuzzProbeAlgorithm', dataFolder: ref.dataFolder, synthetic: true, algorithmStatus: 'Completed', dataPoints: -1, algorithmHistoryDataPoints: -1, expectedStatistics: ref.statistics };
      const out = path.join(runsRoot, 'fuzz', id);
      const [cs, ts] = await Promise.all([
        runRegressionCase(entry, { language: 'CSharp', parameters: ref.parameters, outputDir: path.join(out, 'csharp') }),
        runRegressionCase(entry, { language: 'TypeScript', parameters: ref.parameters, tsEntry, outputDir: path.join(out, 'typescript') }),
      ]);
      // statistics against native
      expect(cs.problems, `C# vs native:\n${formatProblems(entry, cs)}`).toEqual([]);
      expect(ts.problems, `TypeScript vs native:\n${formatProblems(entry, ts)}`).toEqual([]);
      // the probe's counters against native, for both
      const nativeCounters = probeKeys(ref.runtimeStatistics);
      expect(Object.keys(nativeCounters).length).toBeGreaterThan(5);
      for (const [language, run] of [['C#', cs], ['TypeScript', ts]]) {
        const result = JSON.parse(fs.readFileSync(path.join(run.outputDir, 'FuzzProbeAlgorithm.json'), 'utf8'));
        expect(probeKeys(result.runtimeStatistics), `${language} probe counters vs native`).toEqual(nativeCounters);
        expect(result.runtimeStatistics, `${language} runtime statistics vs native`).toEqual(ref.runtimeStatistics);
      }
      // C# vs TypeScript beyond the statistics
      const { problems, info, logDiff } = compareRuns('FuzzProbeAlgorithm', cs.outputDir, ts.outputDir, {}, { cs: cs.summary, ts: ts.summary });
      fs.writeFileSync(path.join(out, 'equivalence.json'), JSON.stringify({ id, problems, info }, null, 1));
      if (logDiff) fs.writeFileSync(path.join(out, 'log.diff'), logDiff);
      expect(problems, `C# vs TypeScript:\n  ${problems.join('\n  ')}\n  report: ${path.join(out, 'equivalence.json')}`).toEqual([]);
    }, 20 * 60 * 1000);
  }
});
