/**
 * Custom data in live mode (round 110, the re-read of NodeLiveDataFeed): a JsData type read from the object store goes through
 * LEAN's live custom data exchange, which the host pumps on every step (PumpCustomData) in place of the consumer thread. The
 * fixture runs as a backtest and as a live replay on a manual clock (the replay provider of tests/live/fixtures/replay-project
 * pushes the SPY minute bars that move the clock): every custom row must reach onData at the same slice time, with the same values.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, beforeAll } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'custom-replay-project');
const replayProvider = path.join(testsRoot, 'fixtures', 'replay-project', 'modules', 'replay.data.ts');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const runsRoot = path.join(repoRoot, 'tests', '.runs', 'live');

async function runFixture(mode) {
  const outputDir = path.join(runsRoot, `custom-${mode}`);
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'CustomReplay', parameters: {},
    overrides: mode === 'live' ? { ...LIVE_ENGINE_DEFAULTS } : {},
  });
  const debug = [];
  const logs = [];
  const saved = { QC_REPLAY_START: process.env.QC_REPLAY_START, QC_REPLAY_END: process.env.QC_REPLAY_END };
  process.env.QC_REPLAY_START = '2013-10-07';
  process.env.QC_REPLAY_END = '2013-10-07';
  let result;
  try {
    result = await runEngineJob({
      config, job: mode, timeoutMs: 5 * 60 * 1000,
      algorithm: { entry: path.join(fixture, 'main.ts'), className: 'CustomReplay', projectDir: fixture },
      live: { dataProvider: replayProvider },
      onLog: (level, message) => logs.push(`${level}: ${message}`),
      onPacket: (type, p) => { if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '')); },
    });
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  return { result, debug, logs, custom: debug.filter((l) => l.startsWith('Custom ')) };
}

describe('custom data through the live feed (a replay on the manual clock)', () => {
  let backtest;
  let live;

  beforeAll(async () => {
    backtest = await runFixture('backtest');
    live = await runFixture('live');
  }, 5 * 60 * 1000);

  test('both runs complete without runtime errors', () => {
    expect(backtest.result.hasRuntimeError, JSON.stringify(backtest.result)).toBe(false);
    expect(live.result.hasRuntimeError, live.logs.slice(-20).join('\n')).toBe(false);
  });

  test('the five rows of the custom file reach onData in the live replay, at the slice times of the backtest', () => {
    expect(backtest.custom, backtest.debug.join('\n')).toHaveLength(5);
    // a row that sets only `time` ends then (JsData.EndTime is Time until set) and is handed out at that minute, in both modes
    expect(backtest.custom[0]).toBe('Custom level=1 time=09:31 end=09:31 at=09:31');
    expect(backtest.custom[4]).toBe('Custom level=5 time=16:00 end=16:00 at=16:00');
    expect(live.custom, [...live.debug, ...live.logs.filter((l) => /custom|Custom|Pulse|PULSE/i.test(l))].join('\n')).toEqual(backtest.custom);
  });
});
