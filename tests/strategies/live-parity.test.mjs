/**
 * User-style strategies (tests/strategies/fixtures) run twice: as a backtest and as a live paper deployment on the replay
 * data provider (fixtures/modules/replay.data.ts pushes the minute bars of the data folder on a manual clock). Prices
 * differ by design (a backtest adjusts them, a live feed is raw), so the comparison masks decimal numbers and checks the
 * shape of every debug line, plus a few lines that must be identical. What this finds is live-loop bugs: a warm-up that
 * never ends, events that fire at other times, hooks that do not run.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test, expect } from 'vitest';
import { runEngineJob } from '../../lib/engine/backtest.mjs';
import { buildEngineConfig, LIVE_ENGINE_DEFAULTS } from '../../lib/engine/config.mjs';
import { dataFolder, runsRoot } from '../regression/helpers.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const repoRoot = path.resolve(fixtures, '..', '..', '..');
// "Processing algorithm warm-up request N%..." is a wall-clock progress line of AlgorithmManager.Stream: a slow runtime (the
// interpreter build, a loaded machine) prints it in the run whose warm-up takes longer, which says nothing about parity
const NOISE = /^(Launching analysis|Algorithm Id:|Your log was|Algorithm starting warm up|Algorithm finished warming up|Processing algorithm warm-up request|New Order Event:|Paper Brokerage account)/;
const strip = (m) => String(m ?? '').replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');
/** decimal numbers become #: prices and values differ between adjusted and raw data, counts and times do not */
export const mask = (line) => line.replace(/-?\d+\.\d+/g, '#');

export async function runBoth(name, { start, end, parameters = {} }) {
  const run = async (mode) => {
    const outputDir = path.join(runsRoot, 'live-parity', `${name}-${Object.values(parameters).join('-') || 'default'}-${mode}`);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: name, parameters,
      overrides: mode === 'live' ? { ...LIVE_ENGINE_DEFAULTS, 'debug-mode': false } : { 'debug-mode': false },
    });
    const debug = [];
    const log = [];
    let runtimeError = null;
    const result = await runEngineJob({
      config, job: mode, timeoutMs: 8 * 60 * 1000,
      algorithm: { entry: path.join(fixtures, `${name}.ts`), className: name, projectDir: fixtures },
      live: mode === 'live' ? { dataProvider: 'replay' } : undefined,
      onLog: (level, message) => log.push(String(message ?? '')),
      onPacket: (type, p) => {
        if (type === 'Debug' && p?.Message && !NOISE.test(strip(p.Message))) debug.push(strip(p.Message));
        if (type === 'RuntimeError') runtimeError = p?.Message ?? 'runtime error';
      },
    });
    const field = (line, key) => (new RegExp(`(?:^|\\s)${key}=(\\S+)`).exec(line ?? '') ?? [])[1];
    return { result, debug, log, runtimeError, find: (re) => debug.find((l) => re.test(l)), all: (re) => debug.filter((l) => re.test(l)), field };
  };
  // the replay provider reads its window from the environment of the engine worker (copied at creation)
  const previous = { start: process.env.QC_REPLAY_START, end: process.env.QC_REPLAY_END };
  process.env.QC_REPLAY_START = start;
  process.env.QC_REPLAY_END = end;
  try {
    const backtest = await run('backtest');
    const live = await run('live');
    return { backtest, live };
  } finally {
    for (const [k, v] of [['QC_REPLAY_START', previous.start], ['QC_REPLAY_END', previous.end]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const completed = (r, what) => {
  expect(r.runtimeError, `${what}: ${r.runtimeError}`).toBeNull();
  expect(r.result.status, what).toBe('Completed');
};

describe('user strategies in a live paper deployment against the backtest', () => {
  test('warm-up ends in live: by time span, by bar count, by daily bars', async () => {
    for (const mode of ['span', 'bars', 'daily']) {
      const { backtest, live } = await runBoth('LiveWarmupWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z', parameters: { mode } });
      completed(backtest, `backtest ${mode}`);
      completed(live, `live ${mode}`);
      // the warm-up data comes from the data folder in both; the live run then sees the replayed bars (780 over two days)
      expect(live.find(/^warmup finished at /), `live ${mode}`).toBeDefined();
      expect(backtest.find(/^end warm=/), `backtest ${mode}`).toMatch(/^end warm=\d+ bars=780 first=2013-10-07T09:31:00\.000Z$/);
      expect(live.find(/^end warm=/), `live ${mode}`).toMatch(/^end warm=\d+ bars=780 first=2013-10-07T09:31:00\.000Z$/);
    }
  }, 20 * 60 * 1000);

  test('contingent orders workbench: identical output (brackets, OCO pairs, cancel propagation, an update applied on the next step, a stop canceling its sibling)', async () => {
    const { backtest, live } = await runBoth('ContingentOrdersWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(backtest.find(/^end /)).toBe('end steps=10 orders=13 filled=3 canceled=10 contingent=12 holdings=0');
    expect(live.debug).toEqual(backtest.debug);
  }, 10 * 60 * 1000);

  // the asset classes beyond equities: the replay provider serves them through the data folder path and entry the engine
  // describes with every subscription (round 68), so the live loop is exercised with option chains, futures, forex, crypto
  test('asset classes: equity options, index options, futures, future options, forex and crypto, crypto futures live against the backtest', async () => {
    // equity options: the chain, Greeks, a straddle, an exercise at expiry; the same lines up to the decimals
    let { backtest, live } = await runBoth('OptionsWorkbench', { start: '2015-12-23T00:00:00Z', end: '2015-12-24T00:00:00Z' });
    completed(backtest, 'options backtest'); completed(live, 'options live');
    expect(live.debug.map(mask)).toEqual(backtest.debug.map(mask));
    expect(live.find(/^end /)).toMatch(/^end chains=600 contracts=19800 call=1 put=2 shares=0 extraPrice=2\.75 securities=74 orders=3 equity=/);
    // the live loop keeps no managed handles behind: the replay yields to the event loop, the bridge sweeps, a final sweep ends the job
    expect(live.result.liveHandles).toBeLessThanOrEqual(10);
    // index options (SPX trades on Chicago hours, its data in Chicago time, the option data in New York time): identical
    ({ backtest, live } = await runBoth('IndexOptionsWorkbench', { start: '2021-01-04T00:00:00Z', end: '2021-01-05T00:00:00Z' }));
    completed(backtest, 'index options backtest'); completed(live, 'index options live');
    expect(live.debug).toEqual(backtest.debug);
    // futures: the chain, the mapped contract, fills on the front and the mapped contract; the live window starts at Monday
    // midnight New York and so misses the Sunday evening session the backtest reads, hence fewer chains and other first bars
    ({ backtest, live } = await runBoth('FuturesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' }));
    completed(backtest, 'futures backtest'); completed(live, 'futures live');
    for (const r of [backtest, live]) {
      expect(r.find(/^front /)).toMatch(/^front ES20Z13 expiry=2013-12-20 last=\S+ bid\/ask=\S+ oi=\d+ volume=\d+ contracts=ES20Z13,ES21H14 multiplier=50 leverage=1$/);
      expect(r.find(/^fill ES20Z13 2 /)).toMatch(/^fill ES20Z13 2 @ \S+ fee=4\.3$/);
      expect(r.find(/^fill ES20Z13 -1 /)).toMatch(/^fill ES20Z13 -1 @ \S+ fee=2\.15$/);
      expect(r.find(/^end /)).toMatch(/^end chains=\d+ continuousBars=\d+ mapped=ES20Z13 changes=0 qty=1 avg=\S+ marginUsed=3800\.00 unrealized=\S+ orders=2 equity=/);
    }
    expect(Number(live.field(live.find(/^end /), 'chains'))).toBeGreaterThan(1000);
    // options on futures: the Sunday rows of the file are pre-market for COMEX; LEAN live filters them but fills the last one
    // forward at Monday's open (LiveFillForwardEnumerator), so the live algorithm sees a quote at 09:40 and buys, while the
    // backtest never reads the Sunday file and sees its first quote at 15:01 with a price of zero for the underlying
    ({ backtest, live } = await runBoth('FutureOptionsWorkbench', { start: '2020-01-05T00:00:00Z', end: '2020-01-06T00:00:00Z' }));
    completed(backtest, 'future options backtest'); completed(live, 'future options live');
    expect(live.debug.slice(0, 2)).toEqual(backtest.debug.slice(0, 2)); // the future, its chain from the data folder, the contract
    expect(backtest.find(/^end /)).toBe('end quotes=120 holding=0 avg=0 value=0 securities=2 orders=0');
    expect(live.find(/^first quote /)).toMatch(/^first quote 2020-01-06T09:40:00\.000Z bid=22\.8 ask=24\.1 price=23\.45 underlyingPrice=1577\.8$/);
    expect(live.find(/^fill /)).toBe('fill OG    200225C01600000 1 @ 20.4 fee=2.47');
    expect(live.find(/^end /)).toMatch(/^end quotes=\d+ holding=1 avg=20\.4 value=2345 securities=2 orders=1$/);
    // forex and crypto (data in UTC, exchanges around the clock): the same fills and refusals; the backtest has the bar that
    // ends at the window's first midnight, the live window starts there
    ({ backtest, live } = await runBoth('CryptoForexWorkbench', { start: '2018-04-04T00:00:00Z', end: '2018-04-04T00:00:00Z' }));
    completed(backtest, 'crypto forex backtest'); completed(live, 'crypto forex live');
    expect(live.debug.slice(0, -1)).toEqual(backtest.debug.slice(0, -1));
    expect(backtest.find(/^end /)).toMatch(/^end quoteBars=1441 tradeBars=1441 events=/);
    expect(live.find(/^end /)).toMatch(/^end quoteBars=1440 tradeBars=1440 events=/);
    const sansBars = (l) => l.replace(/^end quoteBars=\d+ tradeBars=\d+ /, '').replace(/ total=\S+/, ''); // the total is marked at the last bar
    expect(sansBars(live.find(/^end /))).toBe(sansBars(backtest.find(/^end /)));
    // crypto futures (a ZIP64 data file): the same prices, holdings and fills; the margin interest events at 00:00 UTC fall
    // before the live window, which starts at midnight New York
    ({ backtest, live } = await runBoth('CryptoFuturesWorkbench', { start: '2022-12-13T00:00:00Z', end: '2022-12-13T00:00:00Z' }));
    completed(backtest, 'crypto futures backtest'); completed(live, 'crypto futures live');
    expect(live.debug.slice(0, -1)).toEqual(backtest.debug.slice(0, -1));
    expect(backtest.find(/^end /)).toMatch(/^end interest=ADAUSDT=1,BTCUSD=3 fills=/);
    expect(live.find(/^end /)).toMatch(/^end interest=BTCUSD=2 fills=/);
    const parts = (l) => /^end interest=\S+ fills=(.*) cashbook=(\S+) (.*)$/.exec(l).slice(1);
    const [fillsB, cashB, restB] = parts(backtest.find(/^end /)), [fillsL, cashL, restL] = parts(live.find(/^end /));
    expect(fillsL).toBe(fillsB);
    expect(restL).toBe(restB);
    // the funding payments the missed interest events would have made differ by a few cents of USDT
    expect(cashB).toMatch(/^USD:1000000\.0000,BTC:0\.5093,USDT:1999\d\.\d{4},ADA:0\.0000,BUSD:0\.0000$/);
    expect(cashL).toMatch(/^USD:1000000\.0000,BTC:0\.5093,USDT:1999\d\.\d{4},ADA:0\.0000,BUSD:0\.0000$/);
  }, 40 * 60 * 1000);

  test('daily bars workbench: a daily bar built live from the pushed minute bars spans the session and is handed out at the close, as in the backtest', async () => {
    let { backtest, live } = await runBoth('LiveDailyBarsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'daily bars backtest'); completed(live, 'daily bars live');
    expect(backtest.find(/^settings /)).toBe('settings dailyPreciseEndTime=true');
    expect(backtest.all(/^daily /)).toEqual([
      expect.stringMatching(/^daily time=2013-10-07T09:30 end=2013-10-07T16:00 at=2013-10-07T16:00 o=\S+ h=\S+ l=\S+ c=\S+ v=\d+$/),
      expect.stringMatching(/^daily time=2013-10-08T09:30 end=2013-10-08T16:00 at=2013-10-08T16:00 o=\S+ h=\S+ l=\S+ c=\S+ v=\d+$/),
    ]);
    // the live aggregator must know the algorithm's DailyPreciseEndTime: without it the live daily bar would run midnight to
    // midnight and come out a day late; the prices are the minute bars' (the daily file's row differs in the last cents)
    expect(live.all(/^daily /).map(mask), live.debug.join('\n')).toEqual(backtest.all(/^daily /).map(mask));
    expect(live.all(/^ff /)).toEqual([]);
    expect(live.find(/^end /)).toBe('end bars=2');
    // days the data folder has no minute file for (2013-10-14 to 16): the provider pushes the daily file's bar whole, a day
    // long; the daily subscription hands it on with the session's start and end and the file's volume, the internal minute
    // stream of the same symbol drops it (a coarser bar than the stream). Until round 110 the day-long bar went into the
    // session calendar consolidator, which opened a 00:00 to 06:30 bar out of it; the market hours filter dropped that, and
    // the algorithm got the fill forward enumerator's copy ten minutes after the close, flagged fill forward, volume zero
    ({ backtest, live } = await runBoth('LiveDailyBarsWorkbench', { start: '2013-10-14T00:00:00Z', end: '2013-10-16T00:00:00Z', parameters: { start: '2013-10-14', end: '2013-10-16' } }));
    completed(backtest, 'daily bars coarse backtest'); completed(live, 'daily bars coarse live');
    expect(backtest.all(/^daily /)).toEqual([
      'daily time=2013-10-14T09:30 end=2013-10-14T16:00 at=2013-10-14T16:00 o=169.24 h=171.07 l=169.08 c=171.04 v=94276399',
      'daily time=2013-10-15T09:30 end=2013-10-15T16:00 at=2013-10-15T16:00 o=170.52 h=171.15 l=169.47 c=169.72 v=135988023',
      'daily time=2013-10-16T09:30 end=2013-10-16T16:00 at=2013-10-16T16:00 o=170.72 h=172.16 l=170.64 c=172.05 v=130275941',
    ]);
    // the same rows read live from the same file: identical bars, at the same time, no fill forward copy (the price lines
    // differ by construction: the backtest's security has the daily bars only, the live one its internal minute stream)
    const sansPrice = (r) => r.debug.filter((l) => !/^price /.test(l));
    expect(sansPrice(live), live.debug.join('\n')).toEqual(sansPrice(backtest));
    expect(live.find(/^end /)).toBe('end bars=3');
    // a warm-up of two daily bars: LEAN adds the internal minute stream of a daily symbol (the security's live price) with a
    // start of "now" once the warm-up ends. Until round 110 that "now" was the wall clock (the start of a 2013 replay read
    // 2027): the stream's time zone offsets were those of the wall clock's season, frozen, so in a summer replay run in
    // summer its bars were held an hour. Now it is the live clock, and the stream prices the security from the first minute
    ({ backtest, live } = await runBoth('LiveDailyBarsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z', parameters: { start: '2013-10-07', end: '2013-10-08', warmup: 'daily' } }));
    completed(backtest, 'daily bars warm-up backtest'); completed(live, 'daily bars warm-up live');
    const internal = live.log.filter((l) => /DataManager\.AddSubscription\(\): Added SPY,.*Minute,TradeBar,Trade,Raw,OpenInterest,Internal\. Start: /.test(l));
    expect(internal, live.log.filter((l) => /AddSubscription/.test(l)).join('\n')).toHaveLength(1);
    expect(internal[0]).toMatch(/Internal\. Start: 10\/07\/2013 /);
    expect(live.find(/^warmup /)).toBe('warmup finished at 2013-10-07T00:00');
    expect(live.all(/^daily /).map(mask)).toEqual(backtest.all(/^daily /).map(mask));
    // the security's price at 10:30 is the minute bar ending then, live; the backtest has daily bars only
    expect(live.all(/^price /)).toEqual([
      expect.stringMatching(/^price at=2013-10-07T10:30 price=\S+ last=2013-10-07T10:30$/),
      expect.stringMatching(/^price at=2013-10-07T16:30 price=\S+ last=2013-10-07T16:30$/),
      expect.stringMatching(/^price at=2013-10-08T10:30 price=\S+ last=2013-10-08T10:30$/),
      expect.stringMatching(/^price at=2013-10-08T16:30 price=\S+ last=2013-10-08T16:30$/),
    ]);
    expect(live.find(/^end /)).toBe('end bars=2');
  }, 15 * 60 * 1000);

  test('round 113: daily bars across the end of daylight saving time (2013-11-03): the same four bars at the close, live and backtest, before and after the change', async () => {
    // the replay maps New York midnights and the engine its exchange hours with their own zone rules: a clock or an offset
    // frozen at the start of the replay would hand out the bars after the change an hour off, or drop a day
    const { backtest, live } = await runBoth('LiveDailyBarsWorkbench', { start: '2013-10-31T00:00:00Z', end: '2013-11-05T00:00:00Z', parameters: { start: '2013-10-31', end: '2013-11-05' } });
    completed(backtest, 'dst backtest'); completed(live, 'dst live');
    expect(backtest.all(/^daily /).map((l) => l.replace(/ o=.*$/, ''))).toEqual([
      'daily time=2013-10-31T09:30 end=2013-10-31T16:00 at=2013-10-31T16:00',
      'daily time=2013-11-01T09:30 end=2013-11-01T16:00 at=2013-11-01T16:00',
      'daily time=2013-11-04T09:30 end=2013-11-04T16:00 at=2013-11-04T16:00',
      'daily time=2013-11-05T09:30 end=2013-11-05T16:00 at=2013-11-05T16:00',
    ]);
    const sansPrice = (r) => r.debug.filter((l) => !/^price /.test(l));
    expect(sansPrice(live), live.debug.join('\n')).toEqual(sansPrice(backtest));
    // the scheduled events fire at 10:30 and 16:30 New York on both sides of the change, live as in the backtest (the last
    // day's 16:30 is past the end of both runs: the backtest ends with its last bar, the replay ten minutes after it)
    const at = (r) => r.all(/^price /).map((l) => l.slice(0, 'price at=2013-10-31T10:30'.length));
    expect(at(live)).toEqual([...['2013-10-31', '2013-11-01', '2013-11-04'].flatMap((d) => [`price at=${d}T10:30`, `price at=${d}T16:30`]), 'price at=2013-11-05T10:30']);
    expect(at(live)).toEqual(at(backtest));
    expect(live.find(/^end /)).toBe('end bars=4');
  }, 15 * 60 * 1000);

  test('events workbench: identical output', async () => {
    const { backtest, live } = await runBoth('EventsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug).toEqual(backtest.debug);
  }, 10 * 60 * 1000);

  test('combo orders workbench: the combo market, combo limit and combo leg limit orders, their updates and the one-updates-other pair fill identically live', async () => {
    const { backtest, live } = await runBoth('ComboOrdersWorkbench', { start: '2015-12-24T00:00:00Z', end: '2015-12-25T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug).toEqual(backtest.debug);
    expect(live.debug.find((l) => /^end /.test(l))).toBe('end lines=12 failed=0 orders=12 invested=true');
  }, 10 * 60 * 1000);

  test('universe settings workbench: every setting reaches the members live as in the backtest; the scheduled universe is not asked at the start with no rows', async () => {
    const { backtest, live } = await runBoth('UniverseSettingsWorkbench', { start: '2014-03-25T00:00:00Z', end: '2014-04-05T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^us selections=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    expect(backtest.debug.find((l) => /^us selections=/.test(l))).toBe('us selections=2014-03-25:/0 2014-03-31:AAPL+IBM+SPY/7072');
    expect(live.debug.find((l) => /^us selections=/.test(l))).toBe('us selections=2014-03-31:AAPL+IBM+SPY/7072');
  }, 15 * 60 * 1000);

  test('algorithm miscellany workbench: identical output live (the chained option universe, optionChain(), removeOptionContract, the indicators, typed history)', async () => {
    const { backtest, live } = await runBoth('AlgorithmMiscWorkbench', { start: '2015-12-24T00:00:00Z', end: '2015-12-25T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug).toEqual(backtest.debug);
    expect(live.debug.find((l) => /^end /.test(l))).toBe('end lines=12 failed=0 minutes=211 contracts=20');
  }, 10 * 60 * 1000);

  test('order ticket workbench: every ticket, order, event and update reads the same live, prices aside', async () => {
    const { backtest, live } = await runBoth('OrderTicketWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug.map(mask)).toEqual(backtest.debug.map(mask));
    expect(live.debug.find((l) => /^end /.test(l))).toBe('end lines=19 failed=0 orders=4');
  }, 10 * 60 * 1000);

  test('time zones workbench: the London clock, the New York bars, the scheduled events and the Time helpers agree live; only the start line differs', async () => {
    const { backtest, live } = await runBoth('TimeZonesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^time init=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    // a live deployment starts when the clock does and has no end date
    expect(live.debug.find((l) => /^time init=/.test(l))).toBe('time init=zone=Europe/London time=2013-10-07T05:00 utc=2013-10-07T04:00 start=2013-10-07T00:00 end=2050-12-31T00:00');
  }, 10 * 60 * 1000);

  test('security api workbench: the same shape live; prices, volumes and sizes differ with the raw feed', async () => {
    const { backtest, live } = await runBoth('SecurityApiWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const shape = (l) => mask(l).replace(/volume=\d+/g, 'volume=#').replace(/x\d+/g, 'x#');
    expect(live.debug.map(shape)).toEqual(backtest.debug.map(shape));
  }, 10 * 60 * 1000);

  test('data classes, Greek spellings and candlestick sweep workbenches: identical output live', async () => {
    for (const [name, range] of [['DataClassesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }], ['GreekSpellingsWorkbench', { start: '2015-12-24T00:00:00Z', end: '2015-12-25T00:00:00Z' }], ['CandlestickSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' }]]) {
      const { backtest, live } = await runBoth(name, range);
      completed(backtest, 'backtest'); completed(live, 'live');
      expect(live.debug, name).toEqual(backtest.debug);
    }
  }, 20 * 60 * 1000);

  test('slice api workbench: the same shape live, prices aside', async () => {
    const { backtest, live } = await runBoth('SliceApiWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug.map(mask)).toEqual(backtest.debug.map(mask));
  }, 10 * 60 * 1000);

  test('properties sweep workbench: every property reads the same live except the ones live changes by definition', async () => {
    const { backtest, live } = await runBoth('PropertiesSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const liveOnly = /^prop (AlgorithmMode|BrokerageMessageHandler|EndDate|LiveMode|Name|SubscriptionManager) |^usage /;
    const others = (r) => r.debug.filter((l) => !liveOnly.test(l));
    expect(others(live)).toEqual(others(backtest));
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(live, /^prop AlgorithmMode /)).toBe('prop AlgorithmMode init:number:0'); // Live
    expect(find(live, /^prop BrokerageMessageHandler /)).toBe('prop BrokerageMessageHandler init:NodeBrokerageMessageHandler');
    expect(find(live, /^prop EndDate /)).toBe('prop EndDate init:Date:2050-12-31T00:00:00.000Z');
    expect(find(live, /^prop LiveMode /)).toBe('prop LiveMode init:boolean:true');
    expect(find(live, /^prop Name /)).toMatch(/^prop Name init:string:0-0-PropertiesSweepWorkb/);
    // the end snapshot of a live deployment is taken while the feed still runs: the benchmark subscription is still there
    expect(find(live, /^prop SubscriptionManager /)).toBe('prop SubscriptionManager init:SubscriptionManager(count=2) bar:SubscriptionManager(count=3) end:SubscriptionManager(count=3)');
    // the usage line names what live is: a stopped live deployment (the snapshot is taken after the stop), the live flag, a raw benchmark price, the benchmark subscription still there
    const usage = (l) => l.replace(/utcNowStatic=\w+/, 'utcNowStatic=?').replace(/status=\w+/, 'status=?').replace(/mode=\w+/, 'mode=?').replace(/flags=false\/\w+/, 'flags=false/?').replace(/benchmark=[\d.]+/, 'benchmark=#').replace(/subscriptions=\d+/, 'subscriptions=?');
    expect(usage(find(live, /^usage /))).toBe(usage(find(backtest, /^usage /)));
    expect(find(live, /^usage /)).toMatch(/utcNowStatic=false .* status=Stopped mode=Live target=LocalPlatform flags=false\/true\/USD .* subscriptions=3$/);
    expect(find(backtest, /^usage /)).toMatch(/utcNowStatic=true .* status=Running mode=Backtesting target=LocalPlatform flags=false\/false\/USD .* subscriptions=2$/);
  }, 15 * 60 * 1000);

  test('option strategies, statics sweep, modern syntax and hook styles workbenches: identical output live', async () => {
    for (const [name, range] of [['OptionStrategiesWorkbench', { start: '2015-12-23T00:00:00Z', end: '2015-12-24T00:00:00Z' }], ['StaticsSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }], ['ModernSyntaxWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }], ['HookStylesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }]]) {
      const { backtest, live } = await runBoth(name, range);
      completed(backtest, 'backtest'); completed(live, 'live');
      expect(live.debug, name).toEqual(backtest.debug);
    }
  }, 25 * 60 * 1000);

  test('option Greeks and slice types workbenches: the same shape live, prices aside', async () => {
    for (const [name, range] of [['OptionGreeksWorkbench', { start: '2015-12-24T00:00:00Z', end: '2015-12-24T00:00:00Z' }], ['SliceTypesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' }]]) {
      const { backtest, live } = await runBoth(name, range);
      completed(backtest, 'backtest'); completed(live, 'live');
      expect(live.debug.map(mask), name).toEqual(backtest.debug.map(mask));
    }
  }, 15 * 60 * 1000);

  test('setter sweep workbench: every setter reads back the same live; the runtime statistics line is timing', async () => {
    const { backtest, live } = await runBoth('SetterSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^Dps \d+\. /.test(l));
    expect(others(live)).toEqual(others(backtest));
    expect(live.debug.find((l) => /^Dps \d+\. /.test(l))).toMatch(/^Dps \d+\. HistoryDps \d+\. TotalRuntime: /);
  }, 10 * 60 * 1000);

  test('time zone workbench (Tokyo): the exchange, the bars and the scheduled events agree live from the moment the deployment starts', async () => {
    const { backtest, live } = await runBoth('TimeZoneWorkbench', { start: '2013-10-08T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    // the backtest starts at Tokyo midnight of the 8th (15:00 UTC on the 7th, inside the New York session) and sees the
    // 7th's last bars and events; the live deployment starts at 13:00 Tokyo on the 8th and sees the 8th's session alone
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(backtest, /^fired /)).toBe('fired midnight 10-08T00:00 | endOfDay SPY 10-08T04:50 | close-1 10-08T04:59 | at10 10-08T10:00 | open+1 10-08T22:31 utc=10-08T13:31 | at10NY 10-08T23:00 utc=10-08T14:00 | midnight 10-09T00:00');
    expect(find(live, /^fired /)).toBe('fired open+1 10-08T22:31 utc=10-08T13:31 | at10NY 10-08T23:00 utc=10-08T14:00 | midnight 10-09T00:00 | endOfDay SPY 10-09T04:50 | close-1 10-09T04:59');
    expect(find(live, /^line init /)).toBe('line init time=10-08T13:00 utc=10-08T04:00 zone=Asia/Tokyo start=10-08T00:00 end=12-31T00:00');
    expect(find(live, /^line firstBar /)).toBe('line firstBar time=10-08T22:31 utc=10-08T13:31 barTime=10-08T09:30 barEnd=10-08T09:31 sliceTime=10-08T22:31 sliceUtc=10-08T13:31');
    expect(find(live, /^line exchange /)).toBe('line exchange open=true isOpenNow=true localTime=10-08T09:31 nextClose=10-08T16:00');
    expect(find(backtest, /^line algoMidnightBar /)).toBe('line algoMidnightBar time=10-08T00:00 barEnd=10-07T11:00 utc=10-07T15:00');
    expect(find(live, /^line algoMidnightBar /)).toBe('line algoMidnightBar time=10-09T00:00 barEnd=10-08T11:00 utc=10-08T15:00'); // the next Tokyo midnight, inside the 8th's New York session
    expect(find(live, /^end /)).toBe('end time=10-09T05:00 utc=10-08T20:00');
  }, 10 * 60 * 1000);

  test('split workbench: the split warning and the split arrive live as LEAN live delivers them, the warning without a reference price and the split on the calendar day after the warning', async () => {
    const { backtest, live } = await runBoth('SplitWorkbench', { start: '2014-06-05T00:00:00Z', end: '2014-06-09T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^end splits=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    const end = (r) => r.debug.find((l) => /^end splits=/.test(l));
    // LiveAuxiliaryDataEnumerator raises a new tradable date on every calendar day (eight hours after New York midnight) with no
    // last raw price: the warning carries referencePrice 0 and the split follows on Saturday the 7th, not on Monday the 9th
    expect(end(live)).toBe(end(backtest).replace('Warning factor=0.1428572 ref=646.97', 'Warning factor=0.1428572 ref=0').replace('2014-06-09 SplitOccurred', '2014-06-07 SplitOccurred'));
    expect(end(backtest)).toContain('2014-06-09 SplitOccurred factor=0.1428572 ref=645.57 qty=489 avg=92.44');
  }, 15 * 60 * 1000);

  test('second resolution workbench: second bars arrive live one step a second, the first one as in the backtest; the gaps of the data are not filled by the manual clock', async () => {
    const { backtest, live } = await runBoth('SecondResolutionWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(backtest, /^first /)).toBe('first 09:30:01 smaReady=false samples=1 secondBar=1s 09:30:00-09:30:01');
    expect(find(live, /^first /)).toBe(find(backtest, /^first /));
    expect(mask(find(live, /^fill /))).toBe(mask(find(backtest, /^fill /)));
    const counts = (r) => JSON.parse(/^end (\{.*\}) sma=/.exec(find(r, /^end /))[1]);
    expect(counts(backtest)).toEqual({ slices: 23400, spy: 23400, spyQuotes: 23400, ibm: 23400, ibmFillForward: 23010, consolidated: 1560, scheduled: 1921, warmup: 0 });
    const liveCounts = counts(live);
    expect(liveCounts.slices).toBeGreaterThan(22000); // the seconds with data (the backtest fills the rest forward)
    expect(liveCounts.spy).toBe(liveCounts.slices);
    expect(liveCounts.consolidated).toBe(1560);
    expect(liveCounts.scheduled).toBe(1921);
  }, 20 * 60 * 1000);

  test('data access and tick workbenches: ticks arrive live through the queue handler, batched by the second and without an exchange code', async () => {
    const access = await runBoth('DataAccessWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(access.backtest, 'backtest'); completed(access.live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(access.backtest, /^check first tick slice /)).toMatch(/^check first tick slice time=2013-10-07T09:30:00.072Z count=4 type=Trade price=[\d.]+ quantity=268 exchange=ARCA time=2013-10-07T09:30:00.072Z barsInSlice=0 kinds=Quote,Trade$/);
    // the ticks of the first second arrive together at 09:30:01, each with its own time; the packed tick carries no exchange
    expect(find(access.live, /^check first tick slice /)).toMatch(/^check first tick slice time=2013-10-07T09:30:01.000Z count=25 type=Trade price=[\d.]+ quantity=200 exchange= time=2013-10-07T09:30:00.072Z barsInSlice=0 kinds=Quote,Trade$/);
    expect(find(access.live, /^end /)).toBe('end slices=12502 ticks=132104 fillForward=0'); // every tick of the day, in a slice per second
    expect(find(access.backtest, /^end /)).toBe('end slices=57850 ticks=132104 fillForward=0');

    const tick = await runBoth('TickWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(tick.backtest, 'backtest'); completed(tick.live, 'live');
    expect(find(tick.live, /^first trade /)).toMatch(/^first trade time=2013-10-07T09:30:00.007Z price=[\d.]+ last=[\d.]+ quantity=500 exchange= code= sale= parsed=0$/);
    expect(find(tick.live, /^first quote /)).toMatch(/^first quote time=2013-10-07T09:30:00.007Z bid=[\d.]+x1700 ask=0x0 price=[\d.]+$/);
    expect(find(tick.live, /^exchanges /)).toBe('exchanges 1 top =38113');
    expect(mask(find(tick.live, /^order /))).toBe(mask(find(tick.backtest, /^order /)));
    const end = (r) => Object.fromEntries([...find(r, /^end /).matchAll(/(\w+)=(\S+)/g)].map((m) => [m[1], m[2]]));
    const b = end(tick.backtest); const l = end(tick.live);
    expect(b).toMatchObject({ slices: '189103', trades: '38131', quotes: '355594', counted: '658781', suspicious: '0' });
    // the session filter of the feed drops the ticks of the closing second (the backtest keeps them); the counts agree within a tenth of a percent
    expect(Math.abs(Number(l.trades) - 38131)).toBeLessThan(40);
    expect(Math.abs(Number(l.quotes) - 355594)).toBeLessThan(400);
    expect(Number(l.slices)).toBeLessThan(6000); // a slice per second with ticks, plus the bars
    expect(l.suspicious).toBe('0');
  }, 30 * 60 * 1000);

  test('holidays workbench: daily bars arrive live at each close, the early close included; every scheduled event and market-hours answer agrees', async () => {
    const { backtest, live } = await runBoth('HolidaysWorkbench', { start: '2013-11-25T00:00:00Z', end: '2013-12-03T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug).toEqual(backtest.debug);
    // until round 110 the live bars arrived at 16:10 and 13:10: the daily bars the provider pushed whole were mangled by the
    // consolidator, dropped by the market hours filter and replaced by the fill forward enumerator's copies ten minutes later
    expect(backtest.find(/^bars /)).toBe('bars 11-25T16:00 11-26T16:00 11-27T16:00 11-29T13:00 12-02T16:00 12-03T16:00');
    expect(live.find(/^end /)).toBe('end bars=6 fired=27');
  }, 15 * 60 * 1000);

  test('settlement workbench: identical output live (settled and unsettled cash through a week of trades)', async () => {
    const { backtest, live } = await runBoth('SettlementWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug).toEqual(backtest.debug);
  }, 15 * 60 * 1000);

  test('symbol change workbench: the bars carry the new ticker from the rename on, the position stays, both tickers resolve; live raises the event on the calendar day', async () => {
    const { backtest, live } = await runBoth('SymbolChangeWorkbench', { start: '2013-06-27T00:00:00Z', end: '2013-07-02T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const end = (r) => r.debug.find((l) => /^end changes=/.test(l));
    expect(end(backtest)).toContain('changes=hook NWSA->FOXA | 2013-07-01 NWSA->FOXA key=FOXA holding=100 tickers=2013-06-27:NWSA:NWSA 2013-06-28:NWSA:NWSA 2013-07-01:NWSA:FOXA 2013-07-02:NWSA:FOXA byOld=true byNew=true qty=100');
    // LiveAuxiliaryDataEnumerator raises the new date on Saturday the 29th; the feed is resubscribed with the mapped ticker and the bars read FOXA from Monday on
    expect(end(live)).toBe(end(backtest).replace('2013-07-01 NWSA->FOXA key=FOXA', '2013-06-29 NWSA->FOXA key=FOXA'));
    expect(live.debug.filter((l) => !/^end changes=/.test(l))).toEqual(backtest.debug.filter((l) => !/^end changes=/.test(l)));
  }, 15 * 60 * 1000);

  test('history every bar and runtime io workbenches: the same history answers and the same lines live, timing and prices aside', async () => {
    const every = await runBoth('HistoryEveryBarWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(every.backtest, 'backtest'); completed(every.live, 'live');
    const timing = (l) => l.replace(/seconds=[\d.]+ barsPerSecond=\d+/, 'seconds=# barsPerSecond=#');
    expect(every.live.debug.map(timing)).toEqual(every.backtest.debug.map(timing));
    expect(every.live.debug.find((l) => /^end /.test(l))).toMatch(/^end mode=toArray calls=390 served=39000 lastMean=145\.2904 /); // history comes from the data folder in both

    const io = await runBoth('RuntimeIoWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(io.backtest, 'backtest'); completed(io.live, 'live');
    const shape = (l) => mask(l).replace(/V: \d+/g, 'V: #');
    // the backtesting result handler drops a debug message identical to the previous one, the live one delivers both
    const collapsed = io.live.debug.map(shape).filter((l, i, a) => i === 0 || l !== a[i - 1]);
    expect(collapsed).toEqual(io.backtest.debug.map(shape));
    expect(io.live.debug.filter((l) => l === 'same line twice')).toHaveLength(2);
    expect(io.backtest.debug.filter((l) => l === 'same line twice')).toHaveLength(1);
    expect(io.backtest.debug.length).toBeGreaterThan(400);
  }, 15 * 60 * 1000);

  test('corporate actions workbench on daily bars: the fill, the dividend cash and the split arrive live; the split dates, the warning reference and the holding profit differ as LEAN live defines them', async () => {
    const { backtest, live } = await runBoth('CorporateActionsWorkbench', { start: '2014-05-01T00:00:00Z', end: '2014-06-13T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(backtest, /^events /)).toBe('events bought 2014-05-01 at 591.48 | onDividends 1 | dividend 2014-05-08 3.29 ref=592.33 cash=941039.00 | onSplits Warning | split 2014-06-06 Warning factor=0.1428572 ref=647.35 qty=100 avg=592.89 price=647.35 | onSplits SplitOccurred | split 2014-06-09 SplitOccurred factor=0.1428572 ref=645.57 qty=699 avg=84.70 price=92.224322604');
    // the market-on-open order fills on the next daily bar live as in the backtest (the cash after the dividend agrees to the cent); the
    // warning comes at 08:00 New York with no last raw price and the day's price, the split on the calendar day after it
    expect(find(live, /^events /)).toBe('events bought 2014-05-01 at 591.48 | onDividends 1 | dividend 2014-05-08 3.29 ref=592.33 cash=941039.00 | onSplits Warning | split 2014-06-06 Warning factor=0.1428572 ref=0 qty=100 avg=592.89 price=648.31 | onSplits SplitOccurred | split 2014-06-07 SplitOccurred factor=0.1428572 ref=645.57 qty=699 avg=84.70 price=92.24289404');
    expect(find(live, /^beforeSplit /)).toBe(find(backtest, /^beforeSplit /));
    expect(find(backtest, /^end /)).toBe('end qty=699 avg=84.70 value=63805 price=91.28 cash=941131.20 profit=328');
    // the paper brokerage credits a live dividend straight to cash, so the holding's profit does not carry it
    expect(find(live, /^end /)).toBe('end qty=699 avg=84.70 value=63805 price=91.28 cash=941131.22 profit=-1');
    const others = (r) => r.debug.filter((l) => !/^(events|beforeSplit|end) /.test(l));
    expect(others(live)).toEqual(others(backtest));
  }, 20 * 60 * 1000);

  test('share class split workbench on daily bars: the class rename and the position agree live; the backtest alone starts late by its map file', async () => {
    const { backtest, live } = await runBoth('ShareClassSplitWorkbench', { start: '2014-03-25T00:00:00Z', end: '2014-04-10T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    expect(find(backtest, /^slice 2014-03-27 /)).toBe('slice 2014-03-27 GOOG -> GOOCV symbol=GOOCV sameKey=true securityTicker=GOOG holdings=0');
    expect(find(live, /^slice 2014-03-27 /)).toBe('slice 2014-03-27 GOOG -> GOOCV symbol=GOOCV sameKey=true securityTicker=GOOG holdings=10'); // the live data starts two days earlier, the order has filled
    expect(find(live, /^slice 2014-04-03 /)).toBe(find(backtest, /^slice 2014-04-03 /));
    expect(find(backtest, /^end /)).toBe('end googValue=GOOG googSecurityTicker=GOOG byNew=false byOld=true bars={"goog":11,"goocv":11} qty=10');
    expect(find(live, /^end /)).toBe('end googValue=GOOG googSecurityTicker=GOOG byNew=false byOld=true bars={"goog":13,"goocv":13} qty=10');
    expect(backtest.debug.filter((l) => /starting date|starting dates/.test(l))).toHaveLength(2); // the factor and map file adjustments are a backtest's
  }, 20 * 60 * 1000);

  test('accounting workbench on daily bars: the same orders, holdings and open tickets live; the adjusted IBM prices of the backtest and the live dividend path differ', async () => {
    const { backtest, live } = await runBoth('AccountingWorkbench', { start: '2013-12-16T00:00:00Z', end: '2013-12-27T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    for (const re of [/^holding /, /^openOrders /]) expect(find(live, re)).toBe(find(backtest, re));
    expect(find(backtest, /^holding /)).toBe('holding SPY qty=100 avg=179.37 price=178.54 invested=true long=true short=false leverage=1 target=null lastTradeProfit=0 totalDividends=0 totalFees=1 totalSaleVolume=17937 type=Equity');
    // IBM is subscribed in the default adjusted mode: the backtest trades it at adjusted prices, the live feed at raw ones; SPY is raw in both
    const numbers = (l) => l.replace(/-?\d+(\.\d+)?/g, '#');
    expect(numbers(find(live, /^ibm closed /))).toBe(numbers(find(backtest, /^ibm closed /)));
    expect(find(live, /^ibm closed /)).toMatch(/^ibm closed qty=0 invested=false profit=-\d+(\.\d+)? netProfit=-\d+(\.\d+)? fees=2 /);
    // the paper brokerage credits a live dividend straight to cash: the holding's total dividends stay zero
    expect(find(backtest, /^spy after dividend /)).toBe('spy after dividend qty=50 totalDividends=49.5 dividends=SPY:0.99@181.5');
    expect(find(live, /^spy after dividend /)).toBe('spy after dividend qty=50 totalDividends=0 dividends=SPY:0.99@181.5');
    expect(numbers(find(live, /^end /))).toBe(numbers(find(backtest, /^end /)));
    expect(find(live, /^end /)).toMatch(/^end steps=9 failures=0 invested=false .* fees=6 .* orders=7 spyDividends=0 count=2 keys=IBM,SPY$/);
  }, 15 * 60 * 1000);

  test('callbacks workbench on hourly bars: every hook fires the same number of times live but onFrameworkData, which runs on every live time slice; the split dates follow the calendar-day rule', async () => {
    const { backtest, live } = await runBoth('CallbacksWorkbench', { start: '2014-06-06T00:00:00Z', end: '2014-06-10T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const find = (r, re) => r.debug.find((l) => re.test(l));
    const counts = (l) => l.replace(/onFrameworkData=\d+/, 'onFrameworkData=#');
    expect(counts(find(live, /^counts /))).toBe(counts(find(backtest, /^counts /)));
    expect(find(backtest, /^counts /)).toMatch(/ onFrameworkData=27 /);
    expect(Number(/onFrameworkData=(\d+)/.exec(find(live, /^counts /))[1])).toBeGreaterThan(1000); // a call per live time slice, pulses included
    expect(find(backtest, /^warmupFinishedAt=/)).toBe('warmupFinishedAt=2014-06-06T00:00:00.000Z firstDataAt=2014-06-06T00:00:00.000Z');
    expect(find(live, /^warmupFinishedAt=/)).toBe('warmupFinishedAt=2014-06-06T00:00:00.000Z firstDataAt=2014-06-06T08:01:00.000Z'); // the first live slice carries the day's auxiliary data
    expect(find(live, /^changes .*\+IBM /)).toBe('changes 2014-06-09T11:01:00.000Z +IBM - count=1'); // the security added at 11:00 is seen on the next slice
    expect(find(backtest, /^changes .*\+IBM /)).toBe('changes 2014-06-09T11:00:00.000Z +IBM - count=1');
    expect(find(live, /^onSplits AAPL Warning /)).toBe('onSplits AAPL Warning factor=0.1428572 price=0 at 2014-06-06T08:01:00.000Z holdings=0@0');
    expect(find(live, /^onSplits AAPL SplitOccurred /)).toBe('onSplits AAPL SplitOccurred factor=0.1428572 price=645.57 at 2014-06-07T08:00:00.000Z holdings=69@92.85718');
    expect(find(backtest, /^onSplits AAPL SplitOccurred /)).toBe('onSplits AAPL SplitOccurred factor=0.1428572 price=645.57 at 2014-06-09T00:00:00.000Z holdings=69@92.85718');
  }, 15 * 60 * 1000);

  test('consolidator and selector sweeps: every consolidator emits the same counts and every indicator helper reads the same in the live replay (raw prices)', async () => {
    // brick-sized consolidators (renko, range, volume renko) depend on the price scale: the live feed is raw, so the backtest is asked for raw prices too
    const consolidators = await runBoth('ConsolidatorSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z', parameters: { normalization: 'raw' } });
    completed(consolidators.backtest, 'backtest'); completed(consolidators.live, 'live');
    expect(consolidators.live.debug).toEqual(consolidators.backtest.debug);
    expect(consolidators.live.find(/^end /)).toBe('end attached=18 emitting=17 refused=4 failed=1 calendarCalls=2');
    const selectors = await runBoth('SelectorSweepWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(selectors.backtest, 'backtest'); completed(selectors.live, 'live');
    expect(selectors.live.debug).toEqual(selectors.backtest.debug);
  }, 15 * 60 * 1000);

  test('schedule workbench: every event fires at the same manual clock times', async () => {
    const { backtest, live } = await runBoth('ScheduleWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    // two lines differ by construction: the warm-up ends at the deployment's start (midnight New York) rather than at the
    // start of the algorithm day in Chicago time, and the one event after the close (15:45 Chicago) fires at the next pulse
    // of the replayed clock (the provider moves the clock in ten-minute pulses outside the session)
    const comparable = (r) => r.debug.filter((l) => !/^(end warmupBars=|fired on 2013-10-09 15:45)/.test(l));
    expect(comparable(live)).toEqual(comparable(backtest));
    expect(comparable(live).length).toBe(10);
    const end = (r) => r.find(/^end warmupBars=/).replace(/ warmupFinishedAt=\S+/, '').replace(/ firstTrain=immediate \S+/, '');
    expect(end(live)).toBe('end warmupBars=390 bars=1950 removedAfter=removable 2013-10-07T08:35:00.000Z trained=7 offsetHours=5');
    expect(end(live)).toBe(end(backtest));
    expect(live.find(/^end warmupBars=/)).toContain('warmupFinishedAt=2013-10-06T23:00:00.000Z|2013-10-07T04:00:00.000Z');
    expect(live.find(/^fired on 2013-10-09 15:45/)).toBe('fired on 2013-10-09 15:45: 1 first=2013-10-09T15:50:00.000Z|2013-10-09T20:50:00.000Z last=2013-10-09T15:50:00.000Z|2013-10-09T20:50:00.000Z');
  }, 15 * 60 * 1000);

  test('orders workbench: the same orders, statuses and events; cash and fees differ with the prices only', async () => {
    const { backtest, live } = await runBoth('OrdersWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug.length).toBe(backtest.debug.length);
    const end = (r) => r.find(/^end orders=/).replace(/ cash=.*$/, '');
    expect(end(live)).toBe('end orders=15 tickets=12 statuses=Canceled:5 Filled:7 events=38 invested=false');
    expect(end(live)).toBe(end(backtest));
  }, 15 * 60 * 1000);

  test('custom indicator workbench: the same samples and update counts', async () => {
    const { backtest, live } = await runBoth('CustomIndicatorWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const counts = (r) => r.all(/^eod /).map((l) => l.replace(/[a-zA-Z]+=-?\d+\.\d+/g, '').replace(/\s+/g, ' ').trim());
    expect(counts(live)).toEqual(counts(backtest));
    expect(counts(live)[0]).toContain('samples=379 computed=379');
  }, 15 * 60 * 1000);
  test('warm-up, history, inheritance, storage, charting and daily custom data workbenches: identical output', async () => {
    const cases = [
      ['WarmupWorkbench', '2013-10-08T00:00:00Z', '2013-10-09T00:00:00Z'],
      ['HistoryWorkbench', '2013-10-08T00:00:00Z', '2013-10-09T00:00:00Z'],
      ['InheritanceWorkbench', '2013-10-07T00:00:00Z', '2013-10-09T00:00:00Z'],
      ['StorageWorkbench', '2013-10-07T00:00:00Z', '2013-10-11T00:00:00Z'],
      ['ChartingWorkbench', '2013-10-07T00:00:00Z', '2013-10-08T00:00:00Z'],
      // daily custom data from the object store: every row of the file reaches the live algorithm (the ObjectStore fast-forward patch)
      ['CustomDataWorkbench', '2013-10-07T00:00:00Z', '2013-10-11T00:00:00Z'],
      ['SymbolsWorkbench', '2013-10-07T00:00:00Z', '2013-10-07T00:00:00Z'],
      ['ApiSweepWorkbench', '2013-10-07T00:00:00Z', '2013-10-07T00:00:00Z'], // every manifest member of 31 objects reads the same way live
      ['ObjectMethodSweepWorkbench', '2013-10-07T00:00:00Z', '2013-10-07T00:00:00Z'], // every query method of fourteen held objects answers the same way live
      ['MethodSweepWorkbench', '2013-10-07T00:00:00Z', '2013-10-07T00:00:00Z'], // every query method of the algorithm (history included) answers the same way live
      ['InsightsWorkbench', '2013-10-07T00:00:00Z', '2013-10-09T00:00:00Z'],
      ['FilesWorkbench', '2013-10-07T00:00:00Z', '2013-10-07T00:00:00Z'],
    ];
    for (const [name, start, end] of cases) {
      const { backtest, live } = await runBoth(name, { start, end });
      completed(backtest, `backtest ${name}`); completed(live, `live ${name}`);
      expect(live.debug, name).toEqual(backtest.debug);
      expect(live.debug.length, name).toBeGreaterThan(1);
    }
  }, 30 * 60 * 1000);

  test('intraday custom data workbench: minute rows of the object store arrive live as in the backtest, up to the replay end', async () => {
    const { backtest, live } = await runBoth('IntradayCustomDataWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(live.debug.find((l) => /^subscriptions /.test(l))).toBe(backtest.debug.find((l) => /^subscriptions /.test(l)));
    expect(live.debug.find((l) => /^pulse rows /.test(l))).toBe(backtest.debug.find((l) => /^pulse rows /.test(l)));
    // the row that ends at 16:01 is behind the replay's last push at the close: the live list is the backtest's without it
    const spanLive = live.debug.find((l) => /^span rows /.test(l));
    const spanBacktest = backtest.debug.find((l) => /^span rows /.test(l));
    expect(spanBacktest.startsWith(spanLive)).toBe(true);
    expect(spanBacktest.slice(spanLive.length)).toBe(' | 16:01 level=5 time=16:00 end=16:01');
  }, 10 * 60 * 1000);

  test('universe workbench: a coarse universe selects the same symbols live, a day after each file and never on a Saturday', async () => {
    const { backtest, live } = await runBoth('UniverseWorkbench', { start: '2014-03-24T00:00:00Z', end: '2014-04-04T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const selections = (r) => /selections=(.*?) changes=/.exec(r.debug.find((l) => /^end selections=/.test(l)))[1];
    // LEAN live reads the previous trading day's file after 06:00 UTC and lets no universe time pass on a Saturday: the
    // selection the backtest makes on Saturday 2014-03-29 happens on Sunday in live; the picks are the same
    expect(selections(live)).toBe(selections(backtest).replace('2014-03-29:', '2014-03-30:'));
    expect(selections(live).split(' ')).toHaveLength(9);
  }, 10 * 60 * 1000);

  test('subscriptions workbench: a security removed at noon and added back the next morning gets its bars live from the next minute on', async () => {
    const { backtest, live } = await runBoth('SubscriptionsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^end spyBars=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    const end = (r) => r.debug.find((l) => /^end spyBars=/.test(l));
    // the feed starts pushing a security added at 10:00 with the next minute's bar; the backtest counts one bar more for it
    expect(end(live)).toBe(end(backtest).replace('bacBars=510', 'bacBars=509'));
    expect(end(live)).toContain('bacBars=509 barsAfterRemoval=0 removedAt=2013-10-07T12:00:00.000Z removed=true stillListed=true active=BAC,IBM,SPY readdedAt=2013-10-08T10:00:00.000Z same=true');
  }, 10 * 60 * 1000);

  test('security state, indicator, framework and consolidators workbenches: the same shape and counts, price levels aside', async () => {
    // the live feed is raw, the backtest adjusted: every price-level field differs, dimensionless ones and counts agree
    let { backtest, live } = await runBoth('SecurityStateWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest SecurityState'); completed(live, 'live SecurityState');
    const volumes = (l) => mask(l).replace(/(bidSize|saleVolume)=\d+/g, '$1=#'); // sizes and volumes are adjusted with the price in a backtest
    expect(live.debug.map(volumes)).toEqual(backtest.debug.map(volumes));
    expect(live.debug.find((l) => /^sold /.test(l))).toMatch(/^sold invested=false quantity=0 realized=\d+\.\d+ lastTrade=\d+\.\d+ profit=\d+\.\d+ fees=2 /);

    ({ backtest, live } = await runBoth('IndicatorWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' }));
    completed(backtest, 'backtest Indicator'); completed(live, 'live Indicator');
    const dimensionless = (r) => r.debug.filter((l) => /^eod /.test(l)).map((l) => l.match(/^eod \S+|rsi=\S+|adx=\S+|stoK=\S+/g).join(' '));
    expect(dimensionless(live)).toEqual(dimensionless(backtest)); // RSI, ADX and the stochastic are ratios: the same on raw and adjusted prices
    expect(dimensionless(live)).toHaveLength(5);
    // the entry rule compares the close with the moving average and the RSI: raw and adjusted prices cross on different bars
    expect(live.find(/^end updates=/)).toMatch(/^end updates=1950 smaReadyAt=2013-10-07T09:31:00.000Z invested=false orders=\d+$/);

    ({ backtest, live } = await runBoth('FrameworkWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' }));
    completed(backtest, 'backtest Framework'); completed(live, 'live Framework');
    const counts = (r) => r.find(/^end alphaUpdates=/).replace(/ executionOrders=\d+ orders=\d+/, '');
    expect(counts(live)).toBe(counts(backtest)); // the execution model rounds target quantities with the price: a few orders more or less
    expect(counts(live)).toBe('end alphaUpdates=1950 emitted=185 seen=185 total=185 active=8 pcmCalls=1950 riskTriggered=0 securities=3 invested=true');

    ({ backtest, live } = await runBoth('ConsolidatorsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }));
    completed(backtest, 'backtest Consolidators'); completed(live, 'live Consolidators');
    // the replay feed carries minute bars only: the tick, renko, range and quote-tick consolidators of the fixture have nothing live
    for (const name of ['15m', '5m']) expect(live.find(new RegExp(`^count ${name}=`))).toBe(backtest.find(new RegExp(`^count ${name}=`)));
    expect(live.find(/^end highSma=/)).toMatch(/^end highSma=\d+\.\d+ samples=7 removed=2013-10-07 after 37$/);
  }, 20 * 60 * 1000);

  test('optionals and models workbenches: identical but for a price-level quantity and the fee estimates of the backtest sampler', async () => {
    let { backtest, live } = await runBoth('OptionalsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-09T00:00:00Z' });
    completed(backtest, 'backtest Optionals'); completed(live, 'live Optionals');
    const quantity = (l) => l.replace(/^check percentTarget=ok:PortfolioTarget:\d+$/, 'check percentTarget=ok:PortfolioTarget:#'); // 10 percent of the portfolio in shares: a price level
    expect(live.debug.map(quantity)).toEqual(backtest.debug.map(quantity));
    expect(live.debug).toHaveLength(21);

    ({ backtest, live } = await runBoth('ModelsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-09T00:00:00Z' }));
    completed(backtest, 'backtest Models'); completed(live, 'live Models');
    const others = (r) => r.debug.filter((l) => !/^end fills=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    // the fills, fees and slippage of the real orders are the same; the backtest result handler also asks the fee model for the cost of
    // closing the position on every bar (SecurityHolding.TotalCloseProfit behind the unrealized profit it samples), the live one does not
    const fills = (r) => /^end (fills=.*?) feeCalls=/.exec(r.find(/^end fills=/))[1];
    expect(fills(live)).toBe(fills(backtest));
    expect(fills(live)).toBe('fills=1:PartiallyFilled:100:0 1:Filled:100:16.77 3:Filled:40:3.66 4:Filled:-40:3.59 5:PartiallyFilled:-100:0 5:Filled:-100:16.56');
    const byRealOrder = (r) => r.find(/^end fills=/).match(/\b[1-9]\d*:\w+=\d+/g).join(',');
    expect(byRealOrder(live)).toBe(byRealOrder(backtest));
    // the live handler updates portfolio values (and so asks the fee model for the cost of closing) only while the user's exchange is
    // open by the wall clock (LiveTradingResultHandler.UpdatePortfolioValues → UserExchangeIsOpen(DateTime.UtcNow)): during New York
    // hours a live replay estimates on every step too, outside them never, so only the calls for real orders are pinned
    const estimates = (r) => Number((/[ ,]0:None=(\d+)/.exec(r.find(/^end fills=/)) ?? [0, 0])[1]);
    const feeCalls = (r) => Number(/ feeCalls=(\d+) /.exec(r.find(/^end fills=/))[1]);
    expect(feeCalls(live) - estimates(live)).toBe(10);
    expect(feeCalls(backtest) - estimates(backtest)).toBe(10);
    expect(estimates(backtest)).toBeGreaterThan(1000);
  }, 20 * 60 * 1000);

  test('brokerage models workbench: the same checks live, except that LEAN consults the brokerage model about an update in backtests only', async () => {
    const { backtest, live } = await runBoth('BrokerageModelsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    const others = (r) => r.debug.filter((l) => !/^check updateProcessed=/.test(l));
    expect(others(live)).toEqual(others(backtest));
    expect(others(live)).toHaveLength(13);
    // BrokerageTransactionHandler.HandleUpdateOrderRequest asks BrokerageModel.CanUpdateOrder when !LiveMode: live, the brokerage itself
    // answers, and the paper brokerage accepts the update, so the request succeeds and the ticket carries the new quantity
    expect(backtest.find(/^check updateProcessed=/)).toMatch(/^check updateProcessed=true:BrokerageModelRefusedToUpdateOrder:.*:quantity=10:status=Canceled$/);
    expect(live.find(/^check updateProcessed=/)).toBe('check updateProcessed=false:None:null:quantity=20:status=Canceled');
  }, 10 * 60 * 1000);

  test('order edges and proxy protocol workbenches: the same shape, prices aside', async () => {
    let { backtest, live } = await runBoth('OrderEdgesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-08T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    // the backtest warns about the map/factor files of a symbol the strategy orders without subscribing; live has no such pass
    const comparable = backtest.debug.filter((l) => !/^(Due to numerical precision|The starting dates for the following symbols)/.test(l));
    expect(live.debug.map(mask)).toEqual(comparable.map(mask));
    ({ backtest, live } = await runBoth('ProxyProtocolWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z' }));
    completed(backtest, 'backtest'); completed(live, 'live');
    // a backtest adjusts the volume with the price (Adjusted mode); the two bar lines are compared by shape only
    const bar = (l) => /^check bar(String|Json)=/.test(l);
    expect(live.debug.filter((l) => !bar(l)).map(mask)).toEqual(backtest.debug.filter((l) => !bar(l)).map(mask));
    expect(live.debug.length).toBe(35);
    expect(live.find(/^check barString=/)).toMatch(/^check barString=SPY: O: \d+\.\d+ H: \d+\.\d+ L: \d+\.\d+ C: \d+\.\d+ V: \d+$/);
  }, 20 * 60 * 1000);

  test('duck models and portfolio workbenches: what live changes by construction', async () => {
    // LEAN's live transaction handler warns about an order over the shortable quantity and lets the brokerage decide; a
    // backtest refuses it (ExceedsShortableQuantity, -31)
    let { backtest, live } = await runBoth('DuckModelsWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-09T00:00:00Z' });
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(backtest.find(/^end volUpdates=/)).toContain(' refused=Invalid:-31 ');
    expect(live.find(/^end volUpdates=/)).toContain(' refused=Filled:0 ');
    expect(live.find(/^Warning: Order exceeds shortable quantity/)).toBe('Warning: Order exceeds shortable quantity 50 for Symbol SPY requested -200)');
    expect(live.find(/^end volUpdates=/)).toMatch(/^end volUpdates=2340 rateCalls=1 /); // the model calls that follow the data agree
    // the margin call model is Null in live (LEAN), so the fee model is not asked at every step for margin call orders
    ({ backtest, live } = await runBoth('PortfolioWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-11T00:00:00Z' }));
    completed(backtest, 'backtest'); completed(live, 'live');
    expect(backtest.find(/^leverage /)).toBe('leverage spy=4 ibm=2 bac=1 marginCallModel=DefaultMarginCallModel');
    expect(live.find(/^leverage /)).toBe('leverage spy=4 ibm=2 bac=1 marginCallModel=NullMarginCallModel');
    expect(live.find(/^day5 /)).toMatch(/^day5 invested=false cash=\d+ tpv=\d+ closedTrades=\d+ orders=8 filled=7$/);
  }, 20 * 60 * 1000);
});

describe('user code that throws in a live deployment', () => {
  test('a throw in onData, in a scheduled event and in initialize ends the deployment with the same runtime error as the backtest', async () => {
    for (const site of ['onData', 'scheduled', 'initialize']) {
      const { backtest, live } = await runBoth('ErrorMessagesWorkbench', { start: '2013-10-07T00:00:00Z', end: '2013-10-07T00:00:00Z', parameters: { throwIn: site } });
      for (const [mode, r] of [['backtest', backtest], ['live', live]]) {
        expect(r.runtimeError, `${mode} ${site}`).not.toBeNull();
        expect(r.result.hasRuntimeError || r.result.status === 'RuntimeError', `${mode} ${site}: ${r.result.status}`).toBe(true);
        expect(r.result.status, `${mode} ${site}`).not.toBe('Completed');
        expect(r.find(/^end site=/), `${mode} ${site}`).toBeUndefined();
      }
      // the backtesting result handler joins the stack with ' | ', the live one keeps the newlines: compare the first line
      const text = (r) => String(r.runtimeError).replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '').split('\n')[0].split(' | ')[0].trim();
      expect(text(live), `${site}\n live: ${live.runtimeError}\n backtest: ${backtest.runtimeError}`).toBe(text(backtest));
      expect(String(live.runtimeError), site).toMatch(/ErrorMessagesWorkbench\.ts:\d+:\d+/);
    }
  }, 15 * 60 * 1000);
});

describe('a user strategy on a JavaScript brokerage on the real clock', () => {
  const brokerageFile = path.join(repoRoot, 'tests', 'live', 'fixtures', 'sim-project', 'modules', 'sim.brokerage.ts');

  /** deploys a fixture on the simulated exchange for `durationMs` of real time, with the exchange's account state in `env` */
  async function runSim(name, env = {}, durationMs = 8000) {
    const outputDir = path.join(runsRoot, 'live-parity', `${name}-sim`);
    fs.rmSync(outputDir, { recursive: true, force: true });
    fs.mkdirSync(outputDir, { recursive: true });
    const config = buildEngineConfig({
      dataFolder, outputDir, cacheDir: path.join(repoRoot, 'cache'), algorithmTypeName: name, parameters: {},
      overrides: { ...LIVE_ENGINE_DEFAULTS, 'live-mode-brokerage': 'JsBrokerage', 'js-brokerage': brokerageFile, 'js-brokerage-name': 'Sim Exchange', 'transaction-handler': 'QuantConnect.Node.Live.NodeBrokerageTransactionHandler', 'live-step-interval': 100, 'debug-mode': false },
    });
    const keys = ['QC_SIM_SCENARIO', 'QC_SIM_DURATION_MS', 'QC_SIM_CASH', 'QC_SIM_HOLDINGS', 'QC_SIM_OPEN_ORDER'];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const k of keys) delete process.env[k];
    process.env.QC_SIM_DURATION_MS = String(durationMs); // the exchange stops the deployment
    Object.assign(process.env, env);
    const debug = [];
    let runtimeError = null;
    let result;
    try {
      result = await runEngineJob({
        config, job: 'live', timeoutMs: 3 * 60 * 1000,
        algorithm: { entry: path.join(fixtures, `${name}.ts`), className: name, projectDir: fixtures },
        live: { brokerage: { file: brokerageFile, settings: { 'sim-latency-ms': '30', 'sim-api-key': 'demo' } } },
        onPacket: (type, p) => { if (type === 'Debug' && p?.Message) debug.push(strip(p.Message)); if (type === 'RuntimeError') runtimeError = p?.Message ?? 'runtime error'; },
      });
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    return { result, debug, runtimeError };
  }

  test('warm-up with no history, a tick consolidator, a two-second schedule, history() and an order on the simulated exchange', async () => {
    const { result, debug, runtimeError } = await runSim('LiveSimWorkbench');
    expect(runtimeError).toBeNull();
    expect(result.status).toBe('Completed');
    // the warm-up window (five minutes before now) has no data anywhere: the warm-up ends when the first live tick arrives
    expect(debug.find((l) => /^init /.test(l))).toMatch(/^init liveMode=true isWarmingUp=true history=0 startDate=\d{4}-\d{2}-\d{2} utcNowYear=\d{4}$/);
    const end = debug.find((l) => /^end /.test(l));
    expect(end).toMatch(/^end ticks=\d+ consolidated=\d+ emaReady=true scheduled=\d+ warmupFinished=true firstTickAfterWarmup=true ordered=true invested=true$/);
    // the two-second schedule is also fired for the warm-up window as the clock catches up (LEAN scans past events), then live
    expect(Number(/scheduled=(\d+)/.exec(end)[1])).toBeGreaterThan(140);
    expect(debug.filter((l) => /^order 1 /.test(l))).toEqual(['order 1 Submitted 0', 'order 1 Filled 0.1']);
  }, 5 * 60 * 1000);

  test('a restart: cash, a position in the subscribed symbol, a position in a symbol never added and a foreign open order come from the exchange; the order is cancelled and the position liquidated', async () => {
    const { result, debug, runtimeError } = await runSim('LiveRestartWorkbench', { QC_SIM_CASH: '50000', QC_SIM_HOLDINGS: 'BTCUSD:0.5:40000,ETHUSD:2:3000', QC_SIM_OPEN_ORDER: 'BTCUSD:0.1:10000' });
    expect(runtimeError).toBeNull();
    expect(result.status).toBe('Completed');
    expect(debug.find((l) => /^init /.test(l))).toBe('init cash=100000 invested=false securities=BTCUSD'); // setCash before the exchange is asked
    // after the setup: the exchange's cash, the inherited positions (ETHUSD added as an unrequested security at the price the exchange gave), the foreign order with a LEAN id
    expect(debug.find((l) => /^warmupFinished /.test(l))).toBe('warmupFinished cash=50000 btc=0.5@40000 eth=2@3000 price=3000 securities=BTCUSD,ETHUSD');
    expect(debug.find((l) => /^openOrders /.test(l))).toBe('openOrders 1:Limit:0.1@10000:Submitted:from the exchange:sim-1');
    expect(debug.find((l) => /^cancel /.test(l))).toBe('cancel 1 status=CancelPending cancelRequested=true brokerId=sim-1');
    expect(debug.filter((l) => /^order 1 /.test(l))).toEqual(['order 1 CancelPending 0 not mine', 'order 1 Canceled 0 not mine (canceled (brokerIds in the request: sim-1))']);
    expect(debug.filter((l) => /^order 2 /.test(l))).toEqual(['order 2 Submitted 0 inherited position', 'order 2 Filled -0.5 inherited position (filled)']);
    expect(debug.find((l) => /^end /.test(l))).toMatch(/^end btc=0 invested=true cash=\d+\.\d\d orders=2 open=0$/); // ETHUSD is still held; the cash depends on the random walk
  }, 5 * 60 * 1000);
});
