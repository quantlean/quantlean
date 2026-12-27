// The overload matrix: every group of LEAN overloads a JS call cannot tell apart by argument kinds
// (tests/bridge/overload-matrix.json from scripts/overload-matrix.mjs) is bound in strict mode with sample arguments
// inside a running algorithm (fixtures/OverloadMatrixAlgorithm.ts, bridge.bind). The outcomes must match
// tests/bridge/overload-bindings.json: a changed scoring rule, a new tie or an unbound call is a failure to look at.
// QC_UPDATE_BINDINGS=1 rewrites the expected file; QC_OVERLOADS=QCAlgorithm.Consolidate narrows the probe.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';
import { buildMatrix } from '../../scripts/overload-matrix.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const matrixPath = path.join(here, 'overload-matrix.json');
const expectedPath = path.join(here, 'overload-bindings.json');

describe('overload matrix', () => {
  test('the committed matrix is the one the manifest gives', () => {
    const committed = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
    expect(committed.groups).toEqual(buildMatrix());
  });

  test('every colliding group binds a definite overload with sample arguments, and the bindings are the expected ones', async () => {
    const outputDir = path.join(runsRoot, 'bridge', 'OverloadMatrixAlgorithm');
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const out = path.join(outputDir, 'bindings.json');
    const config = buildEngineConfig({
      dataFolder,
      outputDir,
      algorithmTypeName: 'OverloadMatrixAlgorithm',
      parameters: { matrix: matrixPath, out, only: process.env.QC_OVERLOADS ?? '' },
      overrides: { 'debug-mode': false },
    });
    const log = [];
    await runBacktest({
      config,
      algorithm: { entry: path.join(here, 'fixtures', 'OverloadMatrixAlgorithm.ts') },
      onLog: (level, message) => log.push(`${level}: ${message}`),
      onPacket: () => {},
    });
    expect(fs.existsSync(out), `the probe wrote no outcomes:\n${log.join('\n')}`).toBe(true);
    const outcomes = JSON.parse(fs.readFileSync(out, 'utf8'));
    expect(outcomes.length).toBeGreaterThan(0);

    const key = (o) => `${o.type}.${o.member}/${o.arity}(${o.args})`;
    const actual = Object.fromEntries(outcomes.map((o) => [key(o), o.bound ?? (o.tie ? `TIE: ${o.tie}` : o.unbound ? `UNBOUND: ${o.unbound}` : `ERROR: ${o.error}`)]));
    if (process.env.QC_UPDATE_BINDINGS === '1') {
      // a full probe replaces the record; a narrowed one (QC_OVERLOADS) updates its own lines
      const kept = process.env.QC_OVERLOADS && fs.existsSync(expectedPath) ? JSON.parse(fs.readFileSync(expectedPath, 'utf8')) : {};
      fs.writeFileSync(expectedPath, JSON.stringify(Object.fromEntries(Object.entries({ ...kept, ...actual }).sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
    }
    const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    const problems = [];
    for (const [k, v] of Object.entries(actual)) {
      if (!(k in expected)) problems.push(`new call ${k}: ${v}`);
      else if (expected[k] !== v) problems.push(`${k}:\n    expected ${expected[k]}\n    actual   ${v}`);
    }
    if (!process.env.QC_OVERLOADS) {
      for (const k of Object.keys(expected)) if (!(k in actual)) problems.push(`expected call no longer probed: ${k}`);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  }, 10 * 60 * 1000);
});
