/**
 * `quantlean live deploy` interrupted while the engine thread is parked in a brokerage call (round 105): the CLI must not
 * abort the job (and run the kill switch) after its 30 s grace while the engine cannot hear the stop, but wait for the
 * bounded call to return, then let the algorithm stop. Fixture: tests/live/fixtures/stuck-project (a brokerage whose
 * getHistory never answers, a strategy that asks for history in initialize).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, afterAll } from 'vitest';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'stuck-project');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('quantlean live deploy: a SIGINT while the engine is parked in a brokerage call', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
  const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-ws-'));
  const markDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-marks-'));
  const env = { ...process.env, QUANTLEAN_HOME: home, QC_DATA_FOLDER: dataFolder, STUCK_MARK_DIR: markDir };
  let child = null;
  afterAll(() => { try { child?.kill('SIGKILL'); } catch {} });

  test('the stop waits for the bounded history call instead of aborting after 30 s; no kill switch, the algorithm stops', async () => {
    const init = spawnSync(process.execPath, [bin, 'init', '--language', 'typescript'], { cwd: wsRoot, env, encoding: 'utf8' });
    expect(init.status, init.stdout + init.stderr).toBe(0);
    const projectDir = path.join(wsRoot, 'StuckLive');
    fs.cpSync(fixture, projectDir, { recursive: true });
    // the history call is bounded by live-brokerage-history-timeout: 40 s here, longer than the CLI's 30 s grace, so the old
    // behaviour (an abort and the kill switch at 30 s) and the new one (a wait for the call) end differently
    const leanJson = path.join(wsRoot, 'lean.json');
    fs.writeFileSync(leanJson, fs.readFileSync(leanJson, 'utf8').replace(/^\{/, '{\n  "live-brokerage-history-timeout": 40000,'));

    let out = '';
    child = spawn(process.execPath, [bin, 'live', 'deploy', 'StuckLive', '--brokerage', 'Stuck History'], { cwd: wsRoot, env });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));

    const asked = path.join(markDir, 'history-asked');
    const started = Date.now();
    while (!fs.existsSync(asked)) {
      if (Date.now() - started > 120_000) throw new Error(`the engine did not ask for history within 120 s:\n${out}`);
      await sleep(200);
    }
    await sleep(500); // the engine thread is parked in Atomics.wait on the call by now
    const sigintAt = Date.now();
    child.kill('SIGINT');
    const code = await Promise.race([exited, sleep(150_000).then(() => 'still running')]);
    const waited = Date.now() - sigintAt;

    expect(code, out).toBe(0);
    expect(out).toMatch(/SIGINT: stopping the algorithm/);
    // the CLI saw the parked call through the control handle and said so, with the ceiling (history timeout + grace)
    expect(out).toMatch(/SIGINT: the engine is parked in brokerage\.getHistory since \S+; the stop is heard when the call returns \(waiting at most 70 s in all\)/);
    expect(out).not.toMatch(/terminating the engine/);
    // the stop was heard once the call timed out, well past the 30 s that used to end the job
    expect(waited).toBeGreaterThan(30_000);
    // the algorithm ended through the stop (LEAN marks a loop that ran out as Completed), not through a runtime error
    expect(out).toMatch(/Live trading of 'StuckLive' ended \((Stopped|Completed)\)/);
    expect(out).not.toMatch(/ended with a runtime error/);
    const log = fs.readdirSync(path.join(projectDir, 'live')).map((d) => fs.readFileSync(path.join(projectDir, 'live', d, 'log.txt'), 'utf8')).join('\n');
    // the call timed out and JsBrokerage said so (LEAN's HistoryProviderManager swallows the exception and the strategy
    // sees an empty history: without the trace of round 105 the failure would be invisible)
    expect(log).toMatch(/JsBrokerage\.GetHistory\(\): the request for SPY failed Error: the brokerage did not answer 'getHistory' within 40s/);
    expect(log).toMatch(/history answered: 0 bars/);
    expect(log).toMatch(/live: stop requested \(SIGINT\)/);
    // the brokerage's stop ran, its kill switch did not: the engine never died, it was stopped
    expect(fs.existsSync(path.join(markDir, 'stop-ran'))).toBe(true);
    expect(fs.existsSync(path.join(markDir, 'kill-switch-ran'))).toBe(false);
  }, 240_000);
});
