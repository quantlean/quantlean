/**
 * Bridge behaviour that the regression statistics do not cover: errors thrown by JS code, handle lifetime, marshaling.
 */
import path from 'node:path';
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');

async function run(name, overrides = {}) {
  const outputDir = path.join(runsRoot, 'bridge', name);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, overrides: { 'debug-mode': false, ...overrides } });
  const packets = [];
  const log = [];
  const result = await runBacktest({
    config,
    algorithm: { entry: path.join(fixtures, `${name}.ts`) },
    onLog: (level, message) => log.push(`${level}: ${message}`),
    onPacket: (type, packet) => packets.push({ type, packet }),
  });
  return { ...result, packets, log };
}

describe('bridge', () => {
  test('a JS exception in onData ends the backtest with a runtime error carrying the JS message', async () => {
    const { summary, packets } = await run('ThrowingAlgorithm');
    expect(summary.status).toBe('RuntimeError');
    expect(summary.hasRuntimeError).toBe(true);
    const error = packets.find((p) => p.type === 'RuntimeError');
    expect(error?.packet?.Message).toContain('boom from onData');
  }, 120_000);
});
