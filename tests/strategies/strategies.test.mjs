/**
 * Strategies written the way a user writes them (tests/strategies/fixtures/*.ts): each exercises one area of the API in
 * idiomatic TypeScript, runs on the sample data, and logs what the test checks. Found bugs go to the bridge or the engine;
 * the fixtures stay as they were written.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runBacktest } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

export async function runStrategy(name, parameters = {}, overrides = {}) {
  const outputDir = path.join(runsRoot, 'strategies', [name, ...Object.values(parameters)].join('-'));
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  const config = buildEngineConfig({ dataFolder, outputDir, algorithmTypeName: name, parameters, overrides: { 'debug-mode': false, ...overrides } });
  const packets = [];
  const log = [];
  const result = await runBacktest({
    config,
    algorithm: { entry: path.join(fixtures, `${name}.ts`) },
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

const ok = (r) => {
  expect(r.runtimeError?.Message ?? '', r.runtimeError?.StackTrace ?? '').toBe('');
  expect(r.summary.hasRuntimeError).toBe(false);
  expect(r.summary.status).toBe('Completed');
};

describe('strategies written by a user', () => {
  test('indicator workbench: helpers, composition, warm-up, history, windows, charts', async () => {
    const r = await runStrategy('IndicatorWorkbench');
    ok(r);
    // warm-up from history makes the indicators ready before the first bar; indicatorHistory and history return what was asked
    expect(r.find(/after warmUpIndicator/)).toBe('after warmUpIndicator: sma.isReady=true rsi.isReady=true sma.samples=10');
    expect(r.find(/indicatorHistory:/)).toMatch(/^indicatorHistory: count=30 current.count=30 last=\d+\.\d{4}$/);
    expect(r.find(/^history:/)).toMatch(/^history: 10 bars, first=2013-10-04T15:51:00\.000Z lastClose=\d+/);
    // five end-of-day lines: the SMA helper, a manually updated SMA and a plain JS average agree
    const eods = r.all(/^eod 2013-10-/);
    expect(eods).toHaveLength(5);
    for (const line of eods) {
      expect(r.field(line, 'sma')).toBe(r.field(line, 'manual'));
      expect(r.field(line, 'sma')).toBe(r.field(line, 'js'));
      // every helper produced a finite value and the composite indicators follow their inputs
      for (const key of ['ema', 'rsi', 'macd', 'signal', 'bbUpper', 'atr', 'adx', 'stoK', 'vwap', 'obv', 'psar', 'donUpper', 'kchMiddle', 'roc', 'std', 'max', 'min', 'wilr', 'mom', 'tenkan', 'ratio', 'smaOfRsi', 'spread', 'hourly']) {
        expect(Number.isFinite(Number(r.field(line, key))), `${key} in ${line}`).toBe(true);
      }
      expect(Number(r.field(line, 'ratio'))).toBeCloseTo(Number(r.field(line, 'ema')) / Number(r.field(line, 'sma')), 4);
      expect(Number(r.field(line, 'spread'))).toBeLessThan(0); // IBM below SPY in October 2013
      expect(Number(r.field(line, 'max'))).toBeGreaterThanOrEqual(Number(r.field(line, 'min')));
      expect(r.field(line, 'windowCount')).toBe('5');
    }
    expect(Number(r.field(eods[4], 'hourlyBars'))).toBeGreaterThanOrEqual(30);
    const end = r.find(/^end updates=/);
    expect(end).toMatch(/^end updates=1950 smaReadyAt=2013-10-07T09:31:00\.000Z invested=(true|false) orders=\d+$/);
    expect(Number(r.statistics['Total Orders'])).toBeGreaterThan(0);
    // the chart reached the result file
    const result = JSON.parse(fs.readFileSync(path.join(r.outputDir, 'IndicatorWorkbench.json'), 'utf8'));
    expect(Object.keys(result.charts)).toContain('Workbench');
    expect(Object.keys(result.charts.Workbench.series).sort()).toEqual(['RSI', 'SMA', 'SPY']);
    expect(result.charts.Workbench.series.SPY.values.length).toBeGreaterThan(20);
    expect(result.runtimeStatistics?.updates).toBe('1950');
  }, 180_000);

  test('orders workbench: every order helper, updates, cancels, queries, liquidation and bookkeeping', async () => {
    const r = await runStrategy('OrdersWorkbench');
    ok(r);
    expect(r.find(/^buy ticket/)).toMatch(/^buy ticket 4 status=Filled type=Market quantity=10 filled=10 avg=\d+\.\d+$/);
    expect(r.find(/^update response/)).toMatch(/^update response ok limit=\d+\.\d+ qty=100 updates=1$/);
    expect(r.find(/^cancel response/)).toBe('cancel response ok');
    expect(r.find(/^open orders/)).toBe('open orders 4 tickets 4 openTicketIds=5,6,8,9');
    // the processed update changed price, quantity and tag; the helper updates reached the order
    expect(r.find(/^order by id 5/)).toMatch(/^order by id 5 type=Limit status=UpdateSubmitted tag=limit tagged price=\d+\.\d+ quantity=120 timeInForce=GoodTilCanceledTimeInForce$/);
    expect(r.find(/^filled orders/)).toMatch(/^filled orders 8 value=\d+\.\d\d$/);
    expect(r.find(/^liquidate ibm/)).toBe('liquidate ibm: 1 ticket(s), ibm quantity after submit=0');
    const holding = r.find(/^spy holding/);
    expect(holding).toMatch(/invested=true isLong=true$/);
    expect(Number(r.field(holding, 'qty'))).toBe(2029);
    const portfolio = r.find(/^portfolio cash=/);
    expect(Number(r.field(portfolio, 'tpv'))).toBeCloseTo(Number(r.field(portfolio, 'cash')) + Number(r.field(portfolio, 'holdings')), 1);
    expect(Number(r.field(portfolio, 'remaining'))).toBe(Number(r.field(portfolio, 'buyingPower')));
    // the events of each order type
    const events = r.all(/^event /);
    expect(events.filter((l) => / Filled /.test(l)).map((l) => l.split(' ')[2])).toEqual(expect.arrayContaining(['Market', 'MarketOnClose', 'MarketOnOpen']));
    expect(events.filter((l) => / Canceled /.test(l)).map((l) => l.split(' ')[2]).sort()).toEqual(['Limit', 'LimitIfTouched', 'StopLimit', 'StopMarket', 'TrailingStop']);
    expect(r.find(/^moo placed/)).toMatch(/^moo placed: ticket 11 Submitted, tickets now 11$/);
    expect(r.find(/^end orders=/)).toMatch(/^end orders=15 tickets=12 statuses=Canceled:5 Filled:7 events=\d+ invested=false cash=\d+\.\d\d fees=\d+\.\d\d$/);
    expect(r.find(/^limit ticket/)).toBe('limit ticket status=Canceled tag=day 3 cleanup trailing=Canceled lit=Canceled stopLimit=Canceled');
    expect(r.errors).toEqual([]);
  }, 180_000);

  test('framework workbench: universe, alpha, portfolio construction, risk and execution models in TypeScript', async () => {
    const r = await runStrategy('FrameworkWorkbench');
    ok(r);
    expect(r.find(/^alpha securities changed/)).toBe('alpha securities changed: +3 -0 tracked=3');
    const end = r.find(/^end alphaUpdates=/);
    expect(end).toBeDefined();
    // the alpha ran on every bar, every insight it emitted went through the event and into the collection
    expect(r.field(end, 'alphaUpdates')).toBe('1950');
    expect(r.field(end, 'emitted')).toBe(r.field(end, 'seen'));
    expect(r.field(end, 'emitted')).toBe(r.field(end, 'total'));
    expect(Number(r.field(end, 'emitted'))).toBeGreaterThan(50);
    expect(Number(r.field(end, 'active'))).toBeGreaterThan(0);
    expect(r.field(end, 'pcmCalls')).toBe('1950');
    // every order came from the execution model
    expect(r.field(end, 'executionOrders')).toBe(r.field(end, 'orders'));
    expect(Number(r.field(end, 'orders'))).toBeGreaterThan(100);
    expect(r.field(end, 'securities')).toBe('3');
    expect(r.statistics['Total Orders']).toBe(r.field(end, 'orders'));
  }, 180_000);

  test('models workbench: fee, slippage, fill and buying power models, security initializer, custom benchmark, settlement', async () => {
    const r = await runStrategy('ModelsWorkbench');
    ok(r);
    expect(r.find(/^initialized/)).toBe('initialized SPY,IBM leverage=4 feeModel=TieredFeeModel normalization=Raw');
    // the custom buying power model refused the big order with its own reason, surfaced on the ticket
    expect(r.find(/^refused ticket/)).toMatch(/^refused ticket status=Invalid response=.*orders above 5000 shares are refused by the custom buying power model\.$/);
    const end = r.find(/^end fills=/);
    // the fill model split the two large orders in two halves; LEAN charges the fee on the completing fill
    expect(r.field(end, 'fills')).toBe('1:PartiallyFilled:100:0');
    expect(end).toMatch(/fills=1:PartiallyFilled:100:0 1:Filled:100:\d+\.\d+ 3:Filled:40:\d+\.\d+ 4:Filled:-40:\d+\.\d+ 5:PartiallyFilled:-100:0 5:Filled:-100:\d+\.\d+ /);
    expect(r.field(end, 'partials')).toBe('2');
    expect(r.field(end, 'slippageCalls')).toBe('6');
    expect(Number(r.field(end, 'marginChecks'))).toBeGreaterThanOrEqual(5);
    // the fee model is also asked for the hypothetical closing order of every holding (unrealized profit): id 0, status None
    expect(r.field(end, 'feeByOrder')).toMatch(/^1:New=1,1:Submitted=1,1:PartiallyFilled=2,0:None=\d{3,},3:New=1,3:Submitted=\d,4:Submitted=\d,5:PartiallyFilled=2$/);
    expect(Number(r.field(end, 'totalFees'))).toBeGreaterThan(30);
    // one-day delayed settlement: part of the cash is still unsettled at the end
    expect(Number(r.field(end, 'unsettled'))).toBeGreaterThan(0);
    expect(r.field(end, 'benchmark')).toBe('1009');
    expect(r.field(end, 'spyFeeModel')).toBe('TieredFeeModel');
  }, 180_000);
});
