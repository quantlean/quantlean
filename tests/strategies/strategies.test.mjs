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

  test('schedule workbench: date and time rules, named events, warm-up, training, the algorithm time zone', async () => {
    const r = await runStrategy('ScheduleWorkbench');
    ok(r);
    const end = r.find(/^end warmupBars=/);
    // Chicago clock: five hours behind UTC in October; the warm-up covered Friday 2013-10-04 (390 minute bars)
    expect(r.field(end, 'offsetHours')).toBe('5');
    expect(r.field(end, 'warmupBars')).toBe('390');
    expect(r.field(end, 'bars')).toBe('1950');
    expect(r.field(end, 'warmupFinishedAt')).toBe('2013-10-07T00:00:00.000Z|2013-10-07T05:00:00.000Z');
    // scheduled events and training also run during the warm-up day (Friday 2013-10-04)
    expect(end).toContain('removedAfter=removable 2013-10-07T08:35:00.000Z');
    expect(r.field(end, 'trained')).toBe('7');
    expect(r.field(end, 'firstTrain')).toBe('immediate');
    const fired = Object.fromEntries(r.all(/^fired /).map((l) => { const m = /^fired (.+): (\d+) first=(\S+) last=(\S+)$/.exec(l); return [m[1], { count: Number(m[2]), first: m[3], last: m[4] }]; }));
    // exchange rules fire at New York times shown on the Chicago clock; UTC alongside
    expect(fired['open+1']).toEqual({ count: 6, first: '2013-10-04T08:31:00.000Z|2013-10-04T13:31:00.000Z', last: '2013-10-11T08:31:00.000Z|2013-10-11T13:31:00.000Z' });
    expect(fired['close-30']).toEqual({ count: 6, first: '2013-10-04T14:30:00.000Z|2013-10-04T19:30:00.000Z', last: '2013-10-11T14:30:00.000Z|2013-10-11T19:30:00.000Z' });
    expect(fired['weekStart 10:30']).toEqual({ count: 1, first: '2013-10-07T10:30:00.000Z|2013-10-07T15:30:00.000Z', last: '2013-10-07T10:30:00.000Z|2013-10-07T15:30:00.000Z' });
    // at(10, 30, New York) is 09:30 on the Chicago clock
    expect(fired['weekEnd 10:30 NY']).toEqual({ count: 2, first: '2013-10-04T09:30:00.000Z|2013-10-04T14:30:00.000Z', last: '2013-10-11T09:30:00.000Z|2013-10-11T14:30:00.000Z' });
    expect(fired['mon/wed 14:00']).toEqual({ count: 2, first: '2013-10-07T14:00:00.000Z|2013-10-07T19:00:00.000Z', last: '2013-10-09T14:00:00.000Z|2013-10-09T19:00:00.000Z' });
    expect(fired['every 90m (open)'].count).toBe(24);
    expect(fired['on 2013-10-09 15:45']).toEqual({ count: 1, first: '2013-10-09T15:45:00.000Z|2013-10-09T20:45:00.000Z', last: '2013-10-09T15:45:00.000Z|2013-10-09T20:45:00.000Z' });
    expect(fired['noon'].count).toBe(6);
    expect(fired['midnight'].count).toBe(6);
    expect(fired['removable']).toEqual({ count: 2, first: '2013-10-04T08:35:00.000Z|2013-10-04T13:35:00.000Z', last: '2013-10-07T08:35:00.000Z|2013-10-07T13:35:00.000Z' });
    expect(fired['eod SPY'].count).toBe(6);
    expect(fired['monthStart']).toBeUndefined(); // no month start in the window
  }, 180_000);

  test('custom data workbench: a JsData type from the object store, dynamic columns, linked data, consolidation, history', async () => {
    const r = await runStrategy('CustomDataWorkbench');
    ok(r);
    expect(r.find(/^symbols/)).toBe('symbols score=SCORE type=Base linked=SPY hasUnderlying=true underlying=SPY');
    expect(r.find(/^history/)).toBe('history 2 points: 2013-10-04:calm 2013-10-05:bullish');
    const end = r.find(/^end points=/);
    // every row of the file arrived once, with its columns, and set the security price
    expect(r.field(end, 'points')).toBe('2013-10-07:-0.3:bearish:-0.3');
    expect(end).toContain('points=2013-10-07:-0.3:bearish:-0.3 2013-10-08:0.1:calm:0.1 2013-10-09:0.8:bullish:0.8 2013-10-10:0.7:bullish:0.7 2013-10-11:-0.5:bearish:-0.5 ');
    expect(r.field(end, 'linked')).toBe('5');
    expect(end).toContain('consolidated=2013-10-07=0.1 2013-10-09=0.7 ');
    expect(r.field(end, 'orders')).toBe('2');
  }, 180_000);

  test('options workbench: chain filter, Greeks, a straddle, a single contract, the chain provider, exercise', async () => {
    const r = await runStrategy('OptionsWorkbench');
    ok(r);
    expect(r.find(/^chain provider/)).toBe('chain provider: 118 contracts, expiries=2015-12-24');
    const straddle = r.find(/^straddle /);
    expect(straddle).toMatch(/^straddle 2015-12-23T09:31:00\.000Z underlying=752\.33 strike=752\.5 expiry=2015-12-24 /);
    for (const key of ['iv', 'delta', 'gamma', 'vega', 'theta', 'rho', 'theo', 'putDelta']) expect(Number.isFinite(Number(r.field(straddle, key))), key).toBe(true);
    expect(Number(r.field(straddle, 'delta'))).toBeGreaterThan(0.3);
    expect(Number(r.field(straddle, 'delta'))).toBeLessThan(0.7);
    expect(Number(r.field(straddle, 'putDelta'))).toBeLessThan(0);
    expect(r.field(straddle, 'symbol')).toBe('GOOG');
    expect(straddle).toContain('symbol=GOOG  151224C00752500 id=GOOCV W6NBLKKVFQBQ|GOOCV VP83T1ZUHROL');
    const fills = r.all(/^fill /);
    expect(fills[0]).toMatch(/^fill GOOG  151224C00752500 2 @ \d/);
    expect(fills[1]).toMatch(/^fill GOOG  151224P00752500 2 @ \d/);
    // the second day's chain lists the following expiry: one contract subscribed on its own
    expect(r.find(/^extra contract/)).toBe('extra contract GOOG  151231C00755000 right=Call strike=755 expiry=2015-12-31 multiplier=100 underlying=GOOG');
    // exercising one out-of-the-money call: the engine reports the loss, no shares are delivered
    expect(r.find(/^exercise/)).toMatch(/^exercise GOOG  151224C00752500: ticket 3 status=Filled type=OptionExercise$/);
    expect(fills.find((l) => /OTM/.test(l))).toMatch(/^fill GOOG  151224C00752500 -1 @ 0 OTM\. Underlying: 749\.6200\. Loss: -400$/);
    const end = r.find(/^end chains=/);
    expect(r.field(end, 'call')).toBe('1');
    expect(r.field(end, 'put')).toBe('2');
    expect(r.field(end, 'shares')).toBe('0');
    expect(Number(r.field(end, 'extraPrice'))).toBeGreaterThan(0);
    expect(r.field(end, 'orders')).toBe('3');
    expect(Number(r.field(end, 'chains'))).toBeGreaterThan(500);
  }, 180_000);

  test('futures workbench: chain and filter, front contract, continuous contract, properties, margin, history', async () => {
    const r = await runStrategy('FuturesWorkbench');
    ok(r);
    expect(r.find(/^future /)).toBe('future /ES canonical=true mapped=none multiplier=50 minTick=0.25 margin=FutureMarginModel exchange=America/New_York');
    // the same numbers as native LEAN on this data (scripts/native-reference.mjs checkout): the continuous contract has
    // no daily history here and the regular-hours minute history reaches one bar back on the first day
    expect(r.find(/^continuous history in initialize/)).toBe('continuous history in initialize: periods=0 span=0 slices');
    expect(r.find(/^history continuous/)).toBe('history continuous daily=0 minute=1 mappedMinute=1 mappedSpan=1 firstDaily=-');
    const front = r.find(/^front /);
    expect(front).toMatch(/^front ES20Z13 expiry=2013-12-20 last=\d+(\.\d+)? bid\/ask=\d+(\.\d+)?\/\d+(\.\d+)? oi=\d+ volume=\d+ contracts=ES20Z13,ES21H14 multiplier=50 leverage=1$/);
    const fills = r.all(/^fill /);
    expect(fills).toHaveLength(2);
    expect(fills[0]).toMatch(/^fill ES20Z13 2 @ \d+(\.\d+)? fee=4\.3$/);
    expect(fills[1]).toMatch(/^fill ES20Z13 -1 @ \d+(\.\d+)? fee=2\.15$/);
    const end = r.find(/^end chains=/);
    expect(r.field(end, 'chains')).toBe(r.field(end, 'continuousBars'));
    expect(r.field(end, 'mapped')).toBe('ES20Z13');
    expect(r.field(end, 'changes')).toBe('0');
    expect(r.field(end, 'qty')).toBe('1');
    expect(r.field(end, 'orders')).toBe('2');
    expect(Number(r.field(end, 'marginUsed'))).toBeGreaterThan(1000);
  }, 180_000);
});
