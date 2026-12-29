/**
 * Runs a user-style strategy fixture (tests/strategies/fixtures/<name>.ts|.mjs|.cjs) as a backtest and returns what the tests
 * read: the debug lines, the log file lines, the handled errors, the runtime error packet, and small search helpers.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { runBacktest } from '../../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

export async function runStrategy(name, parameters = {}, overrides = {}) {
  const outputDir = path.join(runsRoot, 'strategies', [name, ...Object.values(parameters)].join('-'));
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, parameters, overrides: { 'debug-mode': false, ...overrides } });
  const packets = [];
  const log = [];
  const result = await runBacktest({
    config,
    // the fixture is TypeScript unless it is one of the plain JavaScript entry forms (.mjs, .cjs)
    algorithm: { entry: ['.ts', '.mjs', '.cjs'].map((e) => path.join(fixtures, name + e)).find((f) => fs.existsSync(f)) },
    onLog: (level, message) => log.push(`${level}: ${message}`),
    onPacket: (type, packet) => packets.push({ type, packet }),
  });
  const strip = (m) => String(m ?? '').replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');
  const debug = packets.filter((p) => p.type === 'Debug').map((p) => strip(p.packet?.Message));
  const logFile = path.join(outputDir, `${name}-log.txt`);
  const lines = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').map(strip) : [];
  const errors = packets.filter((p) => p.type === 'HandledError').map((p) => strip(p.packet?.Message));
  const runtimeError = packets.find((p) => p.type === 'RuntimeError')?.packet ?? null;
  // debug() lines are also written to the log file: search both, once per distinct line
  const find = (pattern) => debug.find((l) => pattern.test(l)) ?? lines.find((l) => pattern.test(l));
  const all = (pattern) => [...new Set([...debug, ...lines])].filter((l) => pattern.test(l));
  const field = (line, key) => (new RegExp(`(?:^|\\s)${key}=(\\S+)`).exec(line ?? '') ?? [])[1];
  return { ...result, packets, log, debug, lines, errors, runtimeError, find, all, field, outputDir };
}

/** the run completed without a runtime error */
export const ok = (r) => {
  expect(r.runtimeError?.Message ?? '', r.runtimeError?.StackTrace ?? '').toBe('');
  expect(r.summary.hasRuntimeError).toBe(false);
  expect(r.summary.status).toBe('Completed');
};

