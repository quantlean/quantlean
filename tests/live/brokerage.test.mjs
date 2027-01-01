/**
 * Phase 8 acceptance (PLAN.md §7.2/§9 phase 8): a JavaScript brokerage (modules/sim.brokerage.ts, a simulated exchange in
 * its own thread) executes the orders of the strategy on the real clock.
 *   - ticks reach onData within the step interval; marketOrder → Submitted → Filled through emitOrderEvent; update/cancel;
 *   - a disconnect reaches onBrokerageDisconnect, the reconnect onBrokerageReconnect, and the reconciliation cancels an
 *     order that vanished at the brokerage meanwhile;
 *   - a brokerage that stays disconnected past the deadline stops the algorithm with a runtime error;
 *   - CLI: `live deploy --brokerage "Sim Exchange" -d` with the brokerage's own flag, submit-order / cancel-order / stop.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, afterAll } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';

const testsRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testsRoot, '..', '..');
const fixture = path.join(testsRoot, 'fixtures', 'sim-project');
const brokerageFile = path.join(fixture, 'modules', 'sim.brokerage.ts');
const dataFolder = process.env.QC_DATA_FOLDER ?? path.join(repoRoot, 'lean', 'upstream', 'Data');
const runsRoot = path.join(repoRoot, 'tests', '.runs', 'live');
const bin = path.join(repoRoot, 'bin', 'quantlean.mjs');

const STEP_MS = 100;

async function runSim({ scenario, durationMs, overrides = {}, settings = {}, parameters = {}, onStarted } = {}) {
  const outputDir = path.join(runsRoot, `sim-${Date.now()}`);
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({
    dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: 'SimLive', parameters,
    overrides: {
      ...LIVE_ENGINE_DEFAULTS,
      'live-mode-brokerage': 'JsBrokerage',
      'js-brokerage': brokerageFile,
      'js-brokerage-name': 'Sim Exchange',
      'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler',
      'live-step-interval': STEP_MS,
      ...overrides,
    },
  });
  const debug = [];
  const logs = [];
  const commandResults = [];
  const notifications = [];
  const errors = [];
  const saved = { QC_SIM_SCENARIO: process.env.QC_SIM_SCENARIO, QC_SIM_DURATION_MS: process.env.QC_SIM_DURATION_MS };
  if (scenario) process.env.QC_SIM_SCENARIO = scenario; else delete process.env.QC_SIM_SCENARIO;
  process.env.QC_SIM_DURATION_MS = String(durationMs);
  try {
    const result = await runEngineJob({
      config, job: 'live', timeoutMs: 5 * 60 * 1000,
      algorithm: { entry: path.join(fixture, 'main.ts'), className: 'SimLive', projectDir: fixture },
      live: { brokerage: { file: brokerageFile, settings: { 'sim-latency-ms': '30', 'sim-api-key': 'demo', ...settings } } },
      onLog: (level, message) => logs.push(`${level}: ${message}`),
      onStarted,
      onPacket: (type, p) => {
        if (type === 'Debug' && p?.Message) debug.push(p.Message.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, ''));
        if (type === 'CommandResult') commandResults.push(p);
        if (type === 'Notification') notifications.push(p);
        if (type === 'HandledError' || type === 'RuntimeError') errors.push(p?.Message ?? '');
      },
    });
    return { result, debug, logs, commandResults, notifications, errors, outputDir };
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

describe('JavaScript brokerage (simulated exchange)', () => {
  test('round 110: every kind of notification a live strategy sends reaches the host as a Notification packet that names its kind', async () => {
    const { result, debug, notifications, errors, logs } = await runSim({ durationMs: 4000, parameters: { notify: '1' } });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError, text.slice(-3000)).toBe(false);
    expect(debug.find((l) => /^notify /.test(l))).toBe('notify email=true sms=true web=true telegram=true ftp=true');
    expect(errors, errors.join('\n')).toEqual([]);
    // the host's own shape (round 110): the kind in `type`, camelCase fields, every field of the kind present. Until then the
    // packet was LEAN's serialization, PascalCase for four kinds and the ftp kind's cloud API names, with nothing naming the kind
    expect(notifications.map((n) => n.type)).toEqual(['email', 'sms', 'web', 'telegram', 'ftp']);
    const [email, sms, web, telegram, ftp] = notifications;
    expect(email).toEqual({ type: 'email', address: 'ops@example.com', subject: 'sim started', message: 'first order placed', data: 'data-1', headers: { 'X-Run': 'sim' } });
    expect(sms).toEqual({ type: 'sms', phoneNumber: '+15550100', message: 'first order placed' });
    expect(web).toEqual({ type: 'web', address: 'https://hooks.example.com/sim', data: { placed: true, qty: 0.5 }, headers: { Authorization: 'Bearer t' } });
    expect(telegram).toEqual({ type: 'telegram', id: 'chat-1', message: 'first order placed', token: 'bot-token' });
    expect(ftp).toEqual({ type: 'ftp', hostname: 'ftp.example.com', port: 2121, secure: false, username: 'user', password: 'secret', privateKey: null, passphrase: null, filePath: 'runs/sim.txt', fileContent: Buffer.from('first order placed').toString('base64') });
  }, 120_000);

  test('orders, fills, disconnect/reconnect and tick latency', async () => {
    // disconnect 3.5 s in for 1 s; the brokerage's reconciliation runs on reconnect
    const { result, debug, logs } = await runSim({ scenario: 'disconnect:3500:1000', durationMs: 7000 });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError, text.slice(-4000)).toBe(false);
    expect(result.status).toBe('Completed');

    const events = debug.filter((l) => l.startsWith('OrderEvent '));
    expect(events.find((l) => /^OrderEvent 1 Submitted/.test(l)), text).toBeTruthy();
    const fill = events.find((l) => /^OrderEvent 1 Filled 0\.5 @ \d+(\.\d+)? fee=\d+(\.\d+)? filled/.test(l));
    expect(fill, events.join('\n')).toBeTruthy();
    // the limit order life cycle through brokerage events: Submitted → UpdateSubmitted → Canceled
    expect(events.find((l) => /^OrderEvent 2 Submitted/.test(l)), events.join('\n')).toBeTruthy();
    expect(events.find((l) => /^OrderEvent 2 UpdateSubmitted/.test(l)), events.join('\n')).toBeTruthy();
    expect(events.find((l) => /^OrderEvent 2 Canceled/.test(l)), events.join('\n')).toBeTruthy();

    expect(debug.find((l) => l.startsWith('BrokerageDisconnect ')), text).toBeTruthy();
    expect(debug.find((l) => l.startsWith('BrokerageReconnect ')), text).toBeTruthy();

    const end = debug.find((l) => l.startsWith('End '));
    expect(end, debug.join('\n')).toMatch(/^End qty=0\.5 cash=\d+(\.\d+)? fees=\d+(\.\d+)? limitStage=4/);

    const latency = /^Latency count=(\d+) median=(-?\d+) max=(-?\d+)/.exec(debug.find((l) => l.startsWith('Latency ')) ?? '');
    expect(latency, debug.join('\n')).toBeTruthy();
    const [, count, median, max] = latency.map(Number);
    expect(count).toBeGreaterThan(30); // ~10 ticks/s for ~6 s of streaming
    // a tick is stepped into onData right after it is pushed (step-on-data): the median must be well under the step interval
    expect(median, `median latency ${median} ms`).toBeLessThanOrEqual(STEP_MS + 50);
    expect(max, `max latency ${max} ms`).toBeLessThanOrEqual(2500);

    expect(result.statistics?.['Total Orders']).toBe('2');
  }, 120_000);

  test('round 110: scheduled events fire on the real clock between the slices; a command that is neither a LEAN command nor a payload is answered with an error', async () => {
    const { result, debug, logs, commandResults } = await runSim({
      durationMs: 6000,
      parameters: { schedule: '1' },
      // sent while the loop runs: a JSON array is no command and no payload, a plain object is a payload for onCommand
      onStarted: (control) => setTimeout(() => { control.command('[1, 2]'); control.command(JSON.stringify({ action: 'status' })); }, 2500),
    });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError, text.slice(-4000)).toBe(false);
    // an event every second of the real clock over some six seconds: fired by the host step (NodeLiveRealTimeHandler.Tick)
    const end = debug.find((l) => l.startsWith('End '));
    const scheduled = Number(/scheduled=(\d+)/.exec(end ?? '')?.[1]);
    expect(scheduled, end).toBeGreaterThanOrEqual(3);
    // the payload reached onCommand and was acknowledged
    expect(debug.find((l) => l.startsWith('Command {"action":"status"}')), text).toBeTruthy();
    const callback = commandResults.find((r) => r.command === 'CallbackCommand');
    expect(callback, JSON.stringify(commandResults)).toBeTruthy();
    expect(callback.success).toBe(true);
    // the array is answered too (round 104): a failed result naming the reason, instead of silence the CLI would wait out
    const rejected = commandResults.find((r) => r.success === false);
    expect(rejected, JSON.stringify(commandResults)).toBeTruthy();
    expect(rejected.error).toMatch(/neither a LEAN command nor a payload for onCommand/);
    expect(end).toMatch(/commands=1 /);
  }, 120_000);

  test('a second-resolution subscription on the real clock: the ticks of the exchange are aggregated into one-second bars as the wall clock passes', async () => {
    const { result, debug, logs } = await runSim({ durationMs: 8000, parameters: { resolution: 'Second' } });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError, text.slice(-4000)).toBe(false);
    expect(result.status).toBe('Completed');
    const bars = /^Bars count=(\d+) quoteBars=(\d+) (.*)$/.exec(debug.find((l) => l.startsWith('Bars ')) ?? '');
    expect(bars, debug.join('\n')).toBeTruthy();
    const [, count, quoteBars, list] = bars;
    expect(Number(count)).toBeGreaterThanOrEqual(4); // ~8 s of ticks at 10/s, the first and last seconds partial
    expect(Number(quoteBars)).toBeGreaterThanOrEqual(4);
    const entries = list.split(' ').map((e) => e.split(':'));
    // every bar spans one second, holds the ticks' volume and a close inside its range; the end times advance a second at a time
    for (const e of entries) { expect(e[3]).toBe('1s'); expect(Number(e[4])).toBeGreaterThan(0); expect(e[5]).toBe('true'); }
    const seconds = entries.map((e) => Number(e[0]) * 3600 + Number(e[1]) * 60 + Number(e[2]));
    for (let i = 1; i < seconds.length; i++) expect(seconds[i] - seconds[i - 1], list).toBe(1);
    // the strategy still trades on the aggregated bars: the market order fills through the brokerage
    expect(debug.find((l) => /^OrderEvent 1 Filled 0\.5 @ /.test(l)), text).toBeTruthy();
  }, 120_000);

  test('a brokerage that stays disconnected past the deadline ends the algorithm with a runtime error', async () => {
    const { result, debug, logs } = await runSim({
      scenario: 'disconnect:1500:never', durationMs: 20000,
      overrides: { 'live-brokerage-reconnect-initial-delay-seconds': 2 },
    });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError || result.status === 'RuntimeError', text.slice(-3000)).toBe(true);
    expect(debug.find((l) => l.startsWith('BrokerageDisconnect ')), text).toBeTruthy();
    expect(text).toMatch(/simulated link loss|Brokerage Disconnected|StillDisconnected|disconnected/i);
    expect(debug.find((l) => l.startsWith('BrokerageReconnect '))).toBeUndefined();
  }, 120_000);

  test('a rejected connection fails the deployment', async () => {
    const { result, logs, debug } = await runSim({ durationMs: 5000, settings: { 'sim-api-key': 'bad' } });
    const text = [...debug, ...logs].join('\n');
    expect(result.hasRuntimeError || result.status !== 'Completed', text.slice(-2000)).toBe(true);
    expect(text).toMatch(/invalid API key/);
  }, 120_000);
});

describe('quantlean live deploy with a JavaScript brokerage (CLI)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-home-'));
  const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quantlean-ws-'));
  const env = { ...process.env, QUANTLEAN_HOME: home, QC_DATA_FOLDER: dataFolder, SIM_LATENCY_MS: '25' };
  const run = (args, extra = {}) => {
    const r = spawnSync(process.execPath, [bin, ...args], { cwd: wsRoot, env: { ...env, ...extra }, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr };
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (predicate, timeoutMs, what) => {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
      await sleep(200);
    }
  };
  let projectDir;
  const logText = () => {
    const live = path.join(projectDir, 'live');
    if (!fs.existsSync(live)) return '';
    return fs.readdirSync(live).map((d) => { try { return fs.readFileSync(path.join(live, d, 'log.txt'), 'utf8'); } catch { return ''; } }).join('\n');
  };

  afterAll(() => {
    if (!projectDir) return;
    const live = path.join(projectDir, 'live');
    if (!fs.existsSync(live)) return;
    for (const d of fs.readdirSync(live)) {
      const pidFile = path.join(live, d, 'pid');
      if (fs.existsSync(pidFile)) { try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch {} }
    }
  });

  test('deploy -d, submit-order, cancel-order and stop', async () => {
    const init = run(['init', '--language', 'typescript']);
    expect(init.code, init.out).toBe(0);
    projectDir = path.join(wsRoot, 'SimLive');
    fs.cpSync(fixture, projectDir, { recursive: true });

    const help = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--help']);
    expect(help.code, help.out).toBe(0);
    expect(help.stdout).toMatch(/--sim-latency-ms/); // the brokerage's static options became flags

    const deploy = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo', '-d'], { QC_SIM_DURATION_MS: '0' });
    expect(deploy.code, deploy.out).toBe(0);
    expect(deploy.stdout).toMatch(/Successfully started live trading for 'SimLive'/);
    await waitFor(() => /OrderEvent 1 Filled|OrderEvent: BTCUSD Filled/.test(logText()), 60 * 1000, 'the first fill in the deployment log');

    const order = run(['live', 'submit-order', 'SimLive', '--ticker', 'BTCUSD', '--security-type', 'Crypto', '--market', 'coinbase', '--order-type', 'Limit', '--quantity', '0.1', '--limit-price', '1000']);
    expect(order.code, order.out + logText().slice(-3000)).toBe(0);
    expect(order.stdout).toMatch(/Successfully executed OrderCommand on 'SimLive'/);
    await waitFor(() => /OrderEvent 3 Submitted/.test(logText()), 30 * 1000, 'the submitted limit order');

    const cancel = run(['live', 'cancel-order', 'SimLive', '--order-id', '3']);
    expect(cancel.code, cancel.out + logText().slice(-3000)).toBe(0);
    expect(cancel.stdout).toMatch(/Successfully executed CancelOrderCommand on 'SimLive'/);
    await waitFor(() => /OrderEvent 3 Canceled/.test(logText()), 30 * 1000, 'the cancelled order');

    // a command file the engine cannot read is answered with a failed result at once (round 104), not with a timeout and a
    // guess that the engine is blocked; the CLI only writes JSON, so the file is written here as a foreign tool might
    const deployDir = fs.readdirSync(path.join(projectDir, 'live')).map((d) => path.join(projectDir, 'live', d)).find((d) => fs.existsSync(path.join(d, 'pid')));
    fs.writeFileSync(path.join(deployDir, 'command-broken-1.json'), 'this is not json');
    await waitFor(() => fs.existsSync(path.join(deployDir, 'result-broken-1.json')), 30 * 1000, 'the failed result of the unreadable command');
    const broken = JSON.parse(fs.readFileSync(path.join(deployDir, 'result-broken-1.json'), 'utf8'));
    expect(broken.Success).toBe(false);
    expect(broken.Error).toMatch(/./);
    // a payload LEAN cannot deserialize as one of its commands goes to the strategy's onCommand as a callback command, whose
    // verdict is null here: neither a success nor a failure (before round 104 the CLI printed "Failed" and exited 0)
    const callback = run(['live', 'command', 'SimLive', '--data', '{"$type": "QuantConnect.Commands.NoSuchCommand, QuantConnect.Common"}']);
    expect(callback.code, callback.out).toBe(0);
    expect(callback.stdout).toMatch(/Executed .* on 'SimLive' \(the strategy's onCommand returned no verdict\)/);

    // `live stop` returns once the deployment has ended: the pid file is gone when it says so (round 104)
    const stop = run(['live', 'stop', 'SimLive']);
    expect(stop.code, stop.out).toBe(0);
    expect(stop.stdout).toMatch(/Live trading of 'SimLive' stopped/);
    expect(fs.readdirSync(path.join(projectDir, 'live')).some((d) => fs.existsSync(path.join(projectDir, 'live', d, 'pid')))).toBe(false);
    const log = logText();
    expect(log).toMatch(/End qty=0\.5/);
    expect(log).toMatch(/brokerage transport: Sim Exchange loaded/);
    expect(log).toMatch(/connected to https:\/\/api\.sim\.exchange \(live\)/); // no --testnet: the live endpoint
    expect(log).not.toMatch(/TESTNET/);
  }, 180_000);

  test('--testnet (flag, env, lean.json, --no-testnet) selects the sandbox endpoint; --verbose prints live step lines', async () => {
    projectDir ??= path.join(wsRoot, 'SimLive');
    if (!fs.existsSync(projectDir)) { expect(run(['init', '--language', 'typescript']).code).toBe(0); fs.cpSync(fixture, projectDir, { recursive: true }); }
    const configOf = (out) => { const dir = /output is stored in '([^']+)'/.exec(out)?.[1]; return dir ? JSON.parse(fs.readFileSync(path.join(dir, 'config'), 'utf8')) : null; };

    // the flag: banner, [TESTNET] in the run line, the brokerage connects to its testnet endpoint, the config records it; --verbose adds step lines
    const flag = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo', '--testnet', '--verbose'], { QC_SIM_DURATION_MS: '2500' });
    expect(flag.code, flag.out).toBe(0);
    expect(flag.stdout).toMatch(/brokerage: Sim Exchange \[TESTNET\]/);
    expect(flag.stdout).toMatch(/Sim Exchange runs in TESTNET mode: orders go to the sandbox of the venue, not to live trading/);
    expect(flag.stdout).toMatch(/connected to https:\/\/testnet\.sim\.exchange \(testnet\)/);
    expect(flag.stdout).toMatch(/brokerage transport: Sim Exchange loaded from sim\.brokerage\.ts \[TESTNET\] \(endpoint \{"rest":"https:\/\/testnet\.sim\.exchange"/);
    expect(flag.stdout).toMatch(/live step #\d+: .*engine time \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, status Running, data points \d+ \(\+\d+\), pushed \d+ in \d+ call\(s\), brokerage events \d+, subscriptions \d+, pending commands \d+, bridge \d+ gc run\(s\) released \d+ handle\(s\) in \d+ ms \(live proxies \d+, managed handles \d+, proxies created \d+\), elapsed [\d.]+ s/);
    expect(flag.stdout).toMatch(/live step #\d+ \(final\)/);
    expect(configOf(flag.stdout)?.['brokerage-testnet']).toBe(true);
    expect(configOf(flag.stdout)?.['step-log']).toBe(true);

    // the environment variable alone
    const viaEnv = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo'], { QC_SIM_DURATION_MS: '1500', SIM_EXCHANGE_TESTNET: 'true' });
    expect(viaEnv.code, viaEnv.out).toBe(0);
    expect(viaEnv.stdout).toMatch(/connected to https:\/\/testnet\.sim\.exchange \(testnet\)/);
    expect(viaEnv.stdout).not.toMatch(/live step #/); // no --verbose: no step lines
    expect(configOf(viaEnv.stdout)?.['step-log']).toBe(false);

    // lean.json key, overridden by --no-testnet
    const leanJson = path.join(wsRoot, 'lean.json');
    const original = fs.readFileSync(leanJson, 'utf8');
    fs.writeFileSync(leanJson, original.replace(/^\{/, '{\n  "sim-exchange-testnet": true,'));
    try {
      const viaConfig = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo'], { QC_SIM_DURATION_MS: '1500' });
      expect(viaConfig.code, viaConfig.out).toBe(0);
      expect(viaConfig.stdout).toMatch(/connected to https:\/\/testnet\.sim\.exchange \(testnet\)/);
      const overridden = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo', '--no-testnet'], { QC_SIM_DURATION_MS: '1500', SIM_EXCHANGE_TESTNET: 'true' });
      expect(overridden.code, overridden.out).toBe(0);
      expect(overridden.stdout).toMatch(/connected to https:\/\/api\.sim\.exchange \(live\)/);
      expect(configOf(overridden.stdout)?.['brokerage-testnet']).toBe(false);
    } finally {
      fs.writeFileSync(leanJson, original);
    }

    // brokerages without a testnet
    const paper = run(['live', 'deploy', 'SimLive', '--brokerage', 'Paper Trading', '--data-provider-live', 'replay', '--testnet']);
    expect(paper.code).not.toBe(0);
    expect(paper.stderr).toMatch(/the paper brokerage has no testnet/);
    const bad = run(['live', 'deploy', 'SimLive', '--brokerage', 'Sim Exchange', '--sim-api-key', 'demo'], { QC_SIM_DURATION_MS: '1500', SIM_EXCHANGE_TESTNET: 'maybe' });
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toMatch(/Setting 'testnet' of Sim Exchange must be true or false, got 'maybe'/);
  }, 240_000);
});
