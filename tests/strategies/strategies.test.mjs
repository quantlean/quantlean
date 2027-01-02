/**
 * Strategies written the way a user writes them (tests/strategies/fixtures/*.ts): each exercises one area of the API in
 * idiomatic TypeScript, runs on the sample data, and logs what the test checks. Found bugs go to the bridge or the engine;
 * the fixtures stay as they were written.
 */
import path from 'node:path';
import fs from 'node:fs';
import { describe, test, expect } from 'vitest';
import { runStrategy, ok } from './helpers/run-strategy.mjs';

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

  test('round 110: onMarginCall, every way the JavaScript hook can answer: observe, return the list handed in, return own requests, rewrite the list in place, return nothing at all', async () => {
    // SPY and IBM at forty times leverage: four margin calls on 2013-10-08, eight liquidations. The wrapper hands the JS hook
    // LEAN's request list and executes what it is left with; the tag of the executed orders says whose requests those were
    const runs = {};
    for (const mode of ['observe', 'same', 'replace', 'inplace', 'empty']) runs[mode] = await runStrategy('MarginCallHooksWorkbench', { mode });
    for (const mode of ['observe', 'same', 'replace', 'inplace']) {
      ok(runs[mode]);
      expect(runs[mode].find(/^end /), mode).toBe(`end mode=${mode} calls=4 warnings=25 executed=8 orders=10 invested=true`);
      expect(runs[mode].find(/^handed /), mode).toBe(runs.observe.find(/^handed /));
    }
    expect(runs.observe.find(/^handed /)).toBe('handed SPY:-2678:Margin Call,IBM:-2870:Margin Call | SPY:-3842:Margin Call,IBM:-4125:Margin Call | SPY:-1948:Margin Call,IBM:-2087:Margin Call | SPY:-1595:Margin Call,IBM:-1708:Margin Call');
    // LEAN's own requests, scaled by its model to what restores the margin, under LEAN's tag
    const executed = 'executed IBM:-2870:TAG | SPY:-14:TAG | IBM:-4125:TAG | SPY:-47:TAG | SPY:-1948:TAG | IBM:-1:TAG | SPY:-1595:TAG | IBM:-1:TAG';
    expect(runs.observe.find(/^executed /)).toBe(executed.replaceAll('TAG', 'Margin Call'));
    expect(runs.same.find(/^executed /)).toBe(executed.replaceAll('TAG', 'Margin Call'));
    // the strategy's own requests took their place: a JS array returned (HandleArray), or the list cleared and refilled
    expect(runs.replace.find(/^executed /)).toBe(executed.replaceAll('TAG', 'js replace'));
    expect(runs.inplace.find(/^executed /)).toBe(executed.replaceAll('TAG', 'js inplace'));
    // an empty answer is refused as the Python wrapper refuses it
    expect(runs.empty.summary.hasRuntimeError).toBe(true);
    expect(runs.empty.runtimeError?.Message).toMatch(/OnMarginCall must return a non-empty list of SubmitOrderRequest/);
  }, 300_000);

  test('round 110: the step loop is transparent; one slice per step and a handle budget of one give the same orders, events, statistics and lines as the default steps', async () => {
    // NodeBacktestSynchronizer parks the algorithm manager on a null slice every backtest-step-slices slices, at every
    // backtest-step-handles new managed handles and at every new day; BacktestRuntime releases it on the host's next step.
    // The data stream itself must be untouched: the extreme granularity has to reproduce the default run exactly
    const read = (r) => {
      const json = JSON.parse(fs.readFileSync(path.join(r.outputDir, 'OrdersWorkbench.json'), 'utf8'));
      const events = JSON.parse(fs.readFileSync(path.join(r.outputDir, 'OrdersWorkbench-order-events.json'), 'utf8'));
      return {
        orders: Object.values(json.orders).map((o) => `${o.id}:${o.symbol?.value}:${o.quantity}@${o.price}:${o.status}:${o.time}:${o.lastFillTime}`),
        events: events.map((e) => `${e.orderId}:${e.status}:${e.fillQuantity}@${e.fillPrice}:${e.time}`),
        statistics: { ...json.statistics, ...json.totalPerformance?.portfolioStatistics, ...json.totalPerformance?.tradeStatistics },
        profitLoss: json.profitLoss,
        debug: r.debug.filter((l) => !/completed in .* seconds/.test(l)),
      };
    };
    const coarse = await runStrategy('OrdersWorkbench', { steps: 'default' });
    ok(coarse);
    const fine = await runStrategy('OrdersWorkbench', { steps: 'fine' }, { 'backtest-step-slices': 1, 'backtest-step-handles': 1 });
    ok(fine);
    expect(coarse.summary.slices).toBeGreaterThan(1000);
    expect(coarse.summary.steps).toBeLessThan(10);
    expect(fine.summary.slices).toBe(coarse.summary.slices);
    expect(fine.summary.steps).toBe(fine.summary.slices);
    const a = read(coarse), b = read(fine);
    expect(a.orders.length).toBeGreaterThan(10);
    expect(b.orders).toEqual(a.orders);
    expect(b.events).toEqual(a.events);
    expect(Object.keys(a.statistics).length).toBeGreaterThan(50);
    expect(b.statistics).toEqual(a.statistics);
    expect(b.profitLoss).toEqual(a.profitLoss);
    expect(b.debug).toEqual(a.debug);
  }, 300_000);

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

  test('crypto and forex workbench: cash account, cash book and conversion rates, fractional quantities, refused sells, brokerage model checks', async () => {
    const r = await runStrategy('CryptoForexWorkbench');
    ok(r);
    expect(r.find(/^securities btc/)).toBe('securities btc quote=USD lot=1e-8 minOrder=1e-8 fee=CoinbaseFeeModel buyingPower=CashBuyingPowerModel | eurusd quote=USD lot=1 pip=0.00001 leverage=1 fee=CoinbaseFeeModel');
    expect(r.find(/^cashbook start/)).toBe('cashbook start: USD=100000 BTC=0.5 EUR=0 total=100000');
    const prices = r.find(/^prices btc=/);
    expect(prices).toMatch(/^prices btc=\d+(\.\d+)? bid=\d+(\.\d+)? ask=\d+(\.\d+)? rate=\d+(\.\d+)? \| eurusd=1\.2\d+ bid=1\.2\d+ ask=1\.2\d+ hasQuote=true$/);
    // the BTC conversion rate is the mid price
    expect(Number(r.field(prices, 'rate'))).toBeCloseTo((Number(r.field(prices, 'bid')) + Number(r.field(prices, 'ask'))) / 2, 3);
    // a sell the cash account cannot cover is refused with LEAN's cash-modelling message
    expect(r.find(/^refused status=/)).toMatch(/^refused status=Invalid message=Order Error: ids: \[3\], Insufficient buying power/);
    expect(r.errors.some((e) => /holds 0\.75 BTC.*Sell order is for 2 BTC/.test(e))).toBe(true);
    // the Coinbase brokerage model refuses the forex orders
    expect(r.errors.some((e) => /CoinbaseBrokerageModel does not support Forex/.test(e))).toBe(true);
    const end = r.find(/^end quoteBars=/);
    expect(r.field(end, 'quoteBars')).toBe(r.field(end, 'tradeBars'));
    const events = r.field(end, 'events').split(' ').concat(end.match(/ (?:BTCUSD|EURUSD):\S+/g)?.map((x) => x.trim()) ?? []);
    expect(end).toMatch(/events=BTCUSD:Filled:0\.25@\d+(\.\d+)?:\d+(\.\d+)?USD EURUSD:Invalid:0@0:0QCC BTCUSD:Invalid:0@0:0QCC BTCUSD:Filled:\d+\.\d+@\d+(\.\d+)?:\d+(\.\d+)?USD EURUSD:Invalid:0@0:0QCC BTCUSD:Filled:-\d+\.\d+@\d+(\.\d+)?:\d+(\.\d+)?USD cashbook: /);
    expect(events.length).toBeGreaterThan(0);
    // everything bought was sold: the initial 0.5 BTC is what is left, in the cash book, not in a holding
    expect(end).toContain('BTC=0.5000');
    expect(r.field(end, 'btcQty')).toBe('0');
    expect(r.field(end, 'eurQty')).toBe('0');
    expect(r.field(end, 'open')).toBe('0');
    expect(Number(r.field(end, 'fees'))).toBeGreaterThan(100);
  }, 180_000);

  test('universe workbench: a coarse filter function, rotating selection, security initializer and universe settings', async () => {
    const r = await runStrategy('UniverseWorkbench');
    ok(r);
    expect(r.find(/^universes=/)).toMatch(/^universes=1 keys=FUNDAMENTALUNIVERSE-USA-/);
    const end = r.find(/^end selections=/);
    expect(end).toContain('selections=2014-03-25:AAPL+SPY 2014-03-26:IBM+SPY 2014-03-27:BAC+IBM 2014-03-28:AIG+BAC 2014-03-29:AAPL+AIG 2014-04-01:AAPL+SPY 2014-04-02:IBM+SPY 2014-04-03:BAC+IBM 2014-04-04:AIG+BAC ');
    // each day's change adds the newcomer with a seeded price and the universe leverage, removes the one that left
    expect(end).toContain('changes=2014-03-25:+AAPL(priced,lev2),SPY(priced,lev2):- 2014-03-26:+IBM(priced,lev2):-AAPL 2014-03-27:+BAC(priced,lev2):-SPY 2014-03-28:+AIG(priced,lev2):-IBM 2014-03-29:+AAPL(priced,lev2):-BAC 2014-04-01:+SPY(priced,lev2):-AIG 2014-04-02:+IBM(priced,lev2):-AAPL 2014-04-03:+BAC(priced,lev2):-SPY 2014-04-04:+AIG(priced,lev2):-IBM ');
    // a security that left the universe without holdings leaves the collection; coming back it is created and seeded again
    expect(r.field(end, 'seeded')).toBe('AAPL,AAPL,AIG,AIG,BAC,BAC,IBM,IBM,SPY,SPY');
    expect(r.field(end, 'active')).toBe('AIG,BAC,IBM,SPY');
    expect(r.field(end, 'all')).toBe('AIG,BAC,IBM,SPY');
    expect(r.field(end, 'orders')).toBe('18');
  }, 180_000);

  test('storage workbench: parameters in field initializers, the object store, logging, charts, runtime statistics, quit', async () => {
    const r = await runStrategy('StorageWorkbench', { period: '20', label: 'from-params' });
    expect(r.runtimeError?.Message ?? '').toBe('');
    expect(r.summary.hasRuntimeError).toBe(false);
    // the parameters are already applied when the class fields initialize (the engine sets them after construction)
    expect(r.find(/^parameters/)).toBe('parameters period=20 (number) label=from-params missing=null all={"period":"20","label":"from-params"}');
    // text, bytes and a JSON object round-trip; the file holds plain JSON, nested objects included
    expect(r.find(/^objectStore text/)).toBe(`objectStore text='hello from initialize' bytes=1,2,3,250,251,252 json={"period":20,"label":"from-params","nested":{"ok":true}} keys=bin/bytes.dat|notes/hello.txt|state/params.json contains=true missing=false`);
    expect(r.find(/^objectStore after delete/)).toBe('objectStore after delete keys=notes/hello.txt|state/params.json path=storage/notes/hello.txt');
    expect(JSON.parse(fs.readFileSync(path.join(r.outputDir, 'storage', 'state', 'params.json'), 'utf8'))).toEqual({ period: 20, label: 'from-params', nested: { ok: true } });
    expect(fs.readFileSync(path.join(r.outputDir, 'storage', 'notes', 'hello.txt'), 'utf8')).toBe('hello from initialize');
    expect(fs.existsSync(path.join(r.outputDir, 'storage', 'bin', 'bytes.dat'))).toBe(false);
    // logging at every level reaches its channel
    expect(r.lines).toContain('log line from initialize');
    expect(r.errors).toContain('error line from initialize');
    // quit() ends the run after 12 hourly bars: the state is Stopped, the result still written
    expect(r.find(/^end bars=/)).toBe(`end bars=12 quitAt=12 invested=true progress='bars=12 at 2013-10-08T14:00:00.000Z' keys=notes/hello.txt|notes/progress.txt|state/params.json benchmark=SecurityBenchmark`);
    // LEAN's manager records the stop and then ends the run as Completed
    expect(r.summary.status).toBe('Completed');
    expect(r.lines).toContain('Algorithm Stopped');
    expect(r.log.some((l) => /Algorithm state changed to Stopped/.test(l))).toBe(true);
    const result = JSON.parse(fs.readFileSync(path.join(r.outputDir, 'StorageWorkbench.json'), 'utf8'));
    expect(Object.keys(result.charts.Storage.series).sort()).toEqual(['Equity', 'Trades', 'Volume']);
    expect(result.charts.Storage.series.Equity.values.length).toBe(12);
    expect(result.charts.Storage.series.Trades.values.length).toBe(1);
    expect(result.runtimeStatistics.bars).toBe('12');
    expect(result.runtimeStatistics.label).toBe('from-params');
  }, 180_000);

  test('portfolio workbench: leverage, buying power, shorting, multi-target setHoldings, margin bookkeeping, refused orders', async () => {
    const r = await runStrategy('PortfolioWorkbench');
    ok(r);
    expect(r.find(/^leverage/)).toBe('leverage spy=4 ibm=2 bac=1 marginCallModel=DefaultMarginCallModel');
    const day1 = r.find(/^day1 /);
    // at 1x the quantity for 100% is the cash over the price; the maximum at 4x leverage is four times that
    expect(Number(r.field(day1, 'spyMax'))).toBeGreaterThan(Number(r.field(day1, 'spyQty')) * 3.9);
    expect(day1).toMatch(/buyingPowerSpy=100000 buyingPowerBac=100000 marginRemaining=100000$/);
    const day2 = r.find(/^day2 /);
    expect(day2).toMatch(/spy qty=\d{3,4} isLong=true ibm qty=-\d{3} isShort=true cash=-?\d+ /);
    expect(day2).toMatch(/invested=true shortOk=true$/);
    // long 150% and short 50%: the absolute holdings cost is about twice the equity, margin used well under what remains
    expect(Number(r.field(day2, 'absHoldings'))).toBeGreaterThan(Number(r.field(day2, 'tpv')) * 1.9);
    expect(Number(r.field(day2, 'marginUsed')) + Number(r.field(day2, 'remaining'))).toBeCloseTo(Number(r.field(day2, 'tpv')), -2);
    const day3 = r.find(/^day3 spy=/);
    expect(day3).toMatch(/^day3 spy=0 ibm=\d+ bac=\d+ invested=BAC,IBM fees=\d+\.\d\d profit=-?\d+\.\d\d netProfit=-?\d+\.\d\d$/);
    expect(r.find(/^day3 oversized/)).toBe('day3 oversized status=Invalid error=-3');
    expect(r.errors.some((e) => /ids: \[6\], Insufficient buying power/.test(e))).toBe(true);
    expect(r.find(/^day5 /)).toMatch(/^day5 invested=false cash=\d+ tpv=\d+ closedTrades=4 orders=8 filled=7$/);
    expect(r.find(/^end marginCalls/)).toBe('end marginCalls=0 marginWarnings=0 orders=8');
  }, 180_000);

  test('split workbench: a 7:1 split through a position in raw mode, the warning and the split, raw and adjusted history', async () => {
    const r = await runStrategy('SplitWorkbench');
    ok(r);
    expect(r.find(/^normalization=/)).toBe('normalization=Raw priceFactor=n/a');
    // the same two daily closes in raw and adjusted mode (adjusted to the factor file's last date)
    expect(r.find(/^history raw=/)).toMatch(/^history raw=6\d\d\.\d\d,6\d\d\.\d\d adjusted=\d\d\.\d\d,\d\d\.\d\d$/);
    const end = r.find(/^end splits=/);
    // the warning the day before, the split on the day: both in the slice and in the onSplits hook; 70 shares become 489 (LEAN floors the result)
    expect(end).toContain('splits=onSplits Warning 0.1428572 | 2014-06-06 Warning factor=0.1428572 ref=646.97 qty=70 avg=647.05 | onSplits SplitOccurred 0.1428572 | 2014-06-09 SplitOccurred factor=0.1428572 ref=645.57 qty=489 avg=92.44 ');
    expect(end).toContain('dividends=none');
    expect(end).toMatch(/closes=2014-06-05=6\d\d\.\d+ 2014-06-06=6\d\d\.\d+ 2014-06-09=9\d\.\d+ /);
    expect(end).toMatch(/ qty=489 avg=92\.44 value=\d+ orders=1$/); // the final holding (qty= also appears inside the split lines)
  }, 180_000);

  test('symbol change workbench: NWSA becomes FOXA through a position; the event, the data symbol and the lookups', async () => {
    const r = await runStrategy('SymbolChangeWorkbench');
    ok(r);
    expect(r.find(/^start symbol=/)).toBe('start symbol=NWSA id=NWSA T3MO1488O0H1 permtick=NWSA securityTicker=NWSA');
    const end = r.find(/^end changes=/);
    expect(end).toContain('changes=hook NWSA->FOXA | 2013-07-01 NWSA->FOXA key=FOXA holding=100 ');
    // the data carries the new ticker from the rename day on; the Symbol object the strategy holds keeps the old value
    expect(end).toContain('tickers=2013-06-27:NWSA:NWSA 2013-06-28:NWSA:NWSA 2013-07-01:NWSA:FOXA 2013-07-02:NWSA:FOXA ');
    expect(end).toMatch(/byOld=true byNew=true qty=100 symbolNow=NWSA securityNow=NWSA orders=1$/);
  }, 180_000);

  test('option strategies workbench: OptionStrategies factories as combo orders, legs and tickets, position groups, closing, optionChain()', async () => {
    const r = await runStrategy('OptionStrategiesWorkbench');
    ok(r);
    expect(r.find(/^strategies /)).toBe('strategies underlying=752.33 atm=752.5 above=755 expiry=2015-12-24 straddle=Straddle legs=2 spread=Bull Call Spread legs=2 legRights=Call@752.5x1,Call@755x-1');
    // one ticket per leg, the legs of a strategy share a group
    expect(r.find(/^tickets /)).toBe('tickets straddle=2 ids=1,2 groupId=1 spread=2');
    // two groups of two legs each, both under the option strategy margin model; the holdings add up leg by leg
    expect(r.find(/^groups=/)).toBe('groups=2 descriptions=2leg:OptionStrategyPositionGroupBuyingPowerModel 2leg:OptionStrategyPositionGroupBuyingPowerModel positions=4 marginUsed=0 optionHoldings=GOOG  151224C00752500=3 GOOG  151224C00755000=-1 GOOG  151224P00752500=2');
    expect(r.find(/^closing tickets/)).toBe('closing tickets=2');
    // the helper returns the whole chain, the slice the filtered one
    expect(r.find(/^optionChain helper/)).toBe('optionChain helper contracts=118 sliceContracts=16');
    expect(r.find(/^end fills=/)).toMatch(/^end fills=6 optionHoldings=GOOG  151224C00752500=1 GOOG  151224C00755000=-1 groups=1 orders=6 equity=\d+$/);
  }, 180_000);

  test('consolidators workbench: tick count, Renko, classic Renko, volume Renko, range, a chain, an indicator with a selector, calendar, removal', async () => {
    const r = await runStrategy('ConsolidatorsWorkbench');
    ok(r);
    expect(r.find(/^consolidators for/)).toBe('consolidators for IBM=4 for SPY=6');
    const counts = Object.fromEntries(r.all(/^count /).map((l) => { const m = /^count (\S+)=(\d+) last=(.*)$/.exec(l); return [m[1], { count: Number(m[2]), last: m[3] }]; }));
    // 390 minutes of IBM: 78 five-minute bars, 25 fifteen-minute bars made of them (the last one cut), 37 ten-minute bars before the removal
    expect(counts['5m'].count).toBe(78);
    expect(counts['15m']).toEqual({ count: 25, last: '2013-10-07T15:45:00.000Z period=15' });
    expect(counts.removable).toEqual({ count: 37, last: '2013-10-07T15:40:00.000Z' });
    expect(r.find(/^end highSma=/)).toMatch(/^end highSma=1\d\d\.\d\d samples=7 removed=2013-10-07 after 37$/);
    // the tick-based ones: 483 bars of 500 trade ticks, twelve 30-minute quote bars, bricks and ranges
    expect(counts.tick500.count).toBe(483);
    expect(counts.tick500.last).toMatch(/^2013-10-07T15:59:5\d\.\d{3}Z o=\d+(\.\d+)? c=\d+(\.\d+)? v=\d+$/);
    expect(counts.quote30m.count).toBe(12);
    expect(counts.quote30m.last).toMatch(/^2013-10-07T15:30:00\.000Z bid=1\d\d\.\d+ ask=1\d\d\.\d+$/);
    expect(counts.renko.count).toBeGreaterThan(3);
    expect(counts.renko.last).toMatch(/ o=\d+(\.\d+)? c=\d+(\.\d+)? dir=[12]$/);
    expect(counts.classicRenko.count).toBeGreaterThan(1);
    expect(counts.volumeRenko.count).toBeGreaterThan(20);
    expect(counts.volumeRenko.last).toMatch(/ v=2000000$/);
    expect(counts.range.count).toBeGreaterThan(20);
    expect(counts.weekly).toBeUndefined(); // the week does not end inside the backtest
  }, 300_000);

  test('history workbench: periods, spans and windows, slices of several symbols, quote and tick types, extended hours, last known prices', async () => {
    const r = await runStrategy('HistoryWorkbench');
    ok(r);
    const init = r.find(/^init periods=/);
    // ten bars end at the previous close; a span ending at midnight holds nothing (the market was closed); a window is by clock
    expect(init).toContain('init periods=10 first=2013-10-07T15:51:00.000Z last=2013-10-07T16:00:00.000Z span=0 window=10 windowFirst=2013-10-07T09:32:00.000Z daily=3 dailyFirst=2013-10-03 dailyDefault=780 slices=5 sliceKeys=IBM+SPY quotes=5 ');
    expect(init).toMatch(/ quoteBid=1\d\d\.\d+ ticks=\d{3,} tickTypes=Quote\+Trade typed=3 typedKeys=2 regular=5 extended=95 lastKnown=2 lastKnownTypes=QuoteBar\+TradeBar lastPrice=TradeBar:1\d\d\.\d+$/);
    expect(r.find(/^ondata /)).toBe('ondata now=2013-10-08T10:00:00.000Z recentLast=2013-10-08T10:00:00.000Z recentFirst=2013-10-08T09:58:00.000Z dailyBoth=2 dailyKeys=IBM+SPY|IBM+SPY dataPoints>0=true');
  }, 180_000);

  test('warm-up workbench: by bar count, automatic indicator warm-up, the boundary, history and orders during the warm-up', async () => {
    const r = await runStrategy('WarmupWorkbench');
    ok(r);
    expect(r.find(/^init autoRsi/)).toBe('init autoRsi.isReady=true samples=15 smaSpy.isReady=true warmupPeriod=Minute');
    const end = r.find(/^end warmupBars=/);
    // 120 minute bars before the start, the boundary at midnight, the first live bar at 09:31
    expect(end).toContain('end warmupBars=121 firstWarmup=2013-10-07T14:00:00.000Z lastWarmup=2013-10-07T16:00:00.000Z finishedAt=2013-10-08T00:00:00.000Z firstBar=2013-10-08T09:31:00.000Z bars=780 ');
    expect(end).toContain('readyAtStart=sma=true(101) ema=true(51) rsi=true(16) orderDuringWarmup=Invalid history=2 orders=1 invested=true');
    expect(r.errors.some((e) => /not allowed in Initialize or during warm up: OrderRequest\.Submit/.test(e))).toBe(true);
    // an indicator warmed from history at creation refuses the older warm-up replay (forward only): LEAN logs it
    expect(r.log.some((l) => /forward only indicator: RSI\(14,Wilders,SPY_min\)/.test(l))).toBe(true);
  }, 180_000);

  test('index options workbench: the SPX index, the SPXW weekly chain, a 0DTE put, European style and cash settlement at expiry', async () => {
    const r = await runStrategy('IndexOptionsWorkbench');
    ok(r);
    expect(r.find(/^index /)).toBe('index SPX type=Index tradable=false option=?SPXW canonical=true type=IndexOption underlying=SPX');
    const contract = r.find(/^contract /);
    expect(contract).toMatch(/^contract SPXW  210104P03800000 right=Put strike=3800 expiry=2021-01-04 underlying=3766\.63 style=European settlement=Cash multiplier=100 bid\/ask=\d+(\.\d+)?\/\d+(\.\d+)? iv=0\.\d{4} delta=-0\.\d{4} chain=6 expiries=2021-01-04,2021-01-06,2021-01-08$/);
    // bought at the ask, settled in cash the next day at the index close: (3800 - 3700.65) * 100 - 3590 = 6345
    expect(r.find(/^end events=/)).toBe('end events=Market:SPXW  210104P03800000:1@35.9: | OptionExercise:SPXW  210104P03800000:-1@0:Automatic Exercise. Underlying: 3700.65. Profit: +6345.00 holding=0 indexHolding=0 cashDelta=6345.00 spxPrice=3700.65 orders=2');
  }, 180_000);

  test('crypto futures workbench: coin- and stable-margined perpetuals on Binance, funding data, the margin model, fees in the settlement currency', async () => {
    const r = await runStrategy('CryptoFuturesWorkbench');
    ok(r);
    expect(r.find(/^btc quote=/)).toBe('btc quote=USD base=BTC multiplier=100 lot=1 margin=BinanceCryptoFutureMarginModel leverage=25 interestModel=BinanceFutureMarginInterestRateModel | ada quote=USDT base=ADA multiplier=1 lot=1 | cashbook=USD:1000000,BTC:0.5,USDT:20000,ADA:0');
    expect(r.find(/^prices btc=/)).toMatch(/^prices btc=17\d{3}(\.\d+)? ada=0\.3\d+ btcCash=0\.5 usdtCash=20000$/);
    expect(r.find(/^holdings btc/)).toMatch(/^holdings btc qty=100 avg=17\d{3}(\.\d+)? unrealized=-?\d+\.\d{4} \| ada qty=-1000 avg=0\.3\d+ unrealized=-?\d+\.\d{4} marginUsed=\d+\.\d\d$/);
    const end = r.find(/^end interest=/);
    // funding rates arrived for both, the BTC fees are paid in BTC and the ADA fees in USDT, everything is flat at the end
    expect(r.field(end, 'interest')).toBe('ADAUSDT=1,BTCUSD=3');
    expect(end).toMatch(/fills=BTCUSD:100@17\d{3}(\.\d+)?:0\.000\d+BTC ADAUSDT:-1000@0\.3\d+:0\.\d+USDT ADAUSDT:1000@0\.3\d+:0\.\d+USDT BTCUSD:-100@17\d{3}(\.\d+)?:0\.000\d+BTC /);
    expect(end).toMatch(/cashbook=USD:1000000\.0000,BTC:0\.5\d{3},USDT:\d+\.\d{4},ADA:0\.0000,BUSD:0\.0000 invested=false orders=4 fees=\d+\.\d\d$/);
    expect(r.all(/interest cache mismatch/)).toEqual([]);
  }, 180_000);

  test('future options workbench: a gold future contract and an option on it by explicit symbols, the chain the data folder lists', async () => {
    const r = await runStrategy('FutureOptionsWorkbench');
    ok(r);
    expect(r.find(/^future /)).toBe('future GC28J20 expiry=2020-04-28 multiplier=100 chain=Put@1545/2020-02-25,Call@1600/2020-02-25,Put@1540/2020-03-26,Call@1650/2020-03-26');
    expect(r.find(/^option /)).toBe('option OG    200225C01600000 right=Call strike=1600 expiry=2020-02-25 underlying=GC28J20 style=American settlement=PhysicalDelivery multiplier=100 type=FutureOption');
    // the option quotes arrive but the sample folder has no April gold trades at that hour: the engine holds the option
    // data back (no underlying price), so the contract has no price and the order is refused; LEAN logs why
    expect(r.find(/^first quote/)).toMatch(/^first quote 2020-01-06T15:01:00\.000Z bid=0\.1 ask=20\.4 price=0 underlyingPrice=0$/);
    expect(r.errors.some((e) => /OG    200225C01600000: The security does not have an accurate price/.test(e))).toBe(true);
    expect(r.log.some((l) => /Option underlying GetLastData returned null/.test(l))).toBe(true);
    expect(r.find(/^end quotes=/)).toBe('end quotes=120 holding=0 avg=0 value=0 securities=2 orders=0');
  }, 180_000);

  test('inheritance workbench: a base strategy under the strategy, models subclassed twice, a protected hook returning a Map, super through a JS middle class', async () => {
    const r = await runStrategy('InheritanceWorkbench');
    ok(r);
    const end = r.find(/^end notes=/);
    // the loader picked the leaf (BaseStrategy is exported too); base and leaf each ran their part of initialize and the end hook
    expect(end).toContain('end notes=configure ran, alpha=MomentumAlpha(30) isMomentum=true isAlphaModel=true pcmIsEqualWeighting=true | configured by InheritanceWorkbench | base end bars=1170 ');
    // every insight passed through both JS levels; the protected hook ran for every rebalance and its Map became the weights (half of equal)
    expect(r.field(end, 'updates')).toBe('1170');
    expect(r.field(end, 'decorated')).toBe(r.field(end, 'insights'));
    expect(Number(r.field(end, 'insights'))).toBeGreaterThan(20);
    expect(Number(r.field(end, 'hookCalls'))).toBeGreaterThan(20);
    expect(Number(r.field(end, 'targetsSeen'))).toBeGreaterThan(Number(r.field(end, 'hookCalls')));
    expect(r.field(end, 'weights')).toBe('IBM=0.25,SPY=0.25');
    expect(Number(r.field(end, 'orders'))).toBeGreaterThan(10);
  }, 180_000);

  test('duck models workbench: plain classes as volatility, risk-free rate, settlement, shortable and margin interest models', async () => {
    const r = await runStrategy('DuckModelsWorkbench');
    ok(r);
    expect(r.find(/^installed/)).toBe('installed vol=RollingVolatility settlement=NextDaySettlement shortable=LimitedShortable interest=CountingMarginInterest rate=0.0425 volAtStart=0');
    // the engine reads the JS property back, the same object the strategy holds; the shortable limit refuses the big short (-31)
    expect(r.find(/^day2 /)).toMatch(/^day2 volatility=0\.\d{4} securityVol=true updates=840 settled=\d+\.\d\d unsettled=0\.00 shortableQty=50$/);
    expect(r.find(/^end volUpdates=/)).toMatch(/^end volUpdates=2340 rateCalls=\d+ applied=2 scans>0=true shortableAsks=\d+ interestCalls=\d+ refused=Invalid:-31 cash=\d+\.\d\d orders=3 invested=false$/);
  }, 180_000);

  test('marshalling workbench: numbers at the edges, bigint, Sets, null against undefined, Symbol identity, unicode, read-only writes', async () => {
    const r = await runStrategy('MarshallingWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check ([\w>]+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      cash: '1000000000000', bigintCash: '500000', symbolIdentity: 'true', mapBySymbol: 'yes', symbolString: 'SPY', symbolEqualsString: 'true',
      timeSpanHours: '36', timeSpanAdd: '90', dateMin: 'true', startDate: '2013-10-07T00:00:00.000Z', unicodeTag: 'logged',
      nullOptional: 'object', undefinedOptional: 'object', setToIterable: '2', arrayToParams: '2', groupArray: '1',
      hugeQuantity: 'ok:Invalid', negativeZero: 'ok:0', decimalRoundTrip: '0.3', longVolume: 'number', enumByName: 'Daily',
      barVolumeType: 'number', 'barVolume>0': 'true', slicePropertyAccess: 'true', sliceKeysCount: '2', kvpIteration: 'IBM:number,SPY:number',
      liquidateArray: '0', tagUnicode: 'ünïcödé 🚀', readonlyWrite: '0.9/0.25',
    });
    expect(checks.nanToDecimal).toMatch(/^error:No overload of QCAlgorithm\.LimitOrder accepts \(Symbol, Double, Double\) \(argument 3 is NaN: not a decimal or an integer\)/);
    expect(checks.infinityToDecimal).toMatch(/\(argument 3 is Infinity: not a decimal or an integer\)/);
    expect(checks.nestedArrays).toMatch(/^error:Cannot pass a mixed array/);
    expect(Number(checks.priceDecimals)).toBeGreaterThan(2);
    expect(r.lines).toContain('ünïcödé 🚀 ∑ 日本');
  }, 180_000);

  test('events workbench: several handlers, removing one, sender and data arguments, consolidator, indicator and insight events', async () => {
    const r = await runStrategy('EventsWorkbench');
    ok(r);
    // the first handler stops at noon when it is removed (150 of the 390 updates), the second sees them all; the consolidator
    // handler got the consolidator as sender 13 times, the indicator handler a dated point 150 times
    expect(r.find(/^end first=/)).toBe('end first=150 removedAfter=150 second=390 senderOk=163 consolidated=13 insightsEvents=1 samples=390');
  }, 180_000);

  test('proxy protocol workbench: a managed proxy as a JavaScript value', async () => {
    const r = await runStrategy('ProxyProtocolWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      string: 'SPY', template: 'SPY', json: 'ok:{"value":"SPY","id":"SPY R735QTJ8XC9X","permtick":"SPY"}', jsonSecurity: 'ok:{}', typeof: 'object',
      instanceofEquity: 'true', instanceofSecurity: 'true', instanceofQCSymbol: 'true', notInstanceofOption: 'false',
      // one managed object, one proxy; a Symbol equal to one already held is interned (ObjectRegistry), so === holds for it too
      sameProxy: 'true', equalsOther: 'true', tripleEqualsCreated: 'true',
      // members resolve lazily: `in` and Object.keys do not see them; on a type with an indexer a bracket read of a non-member key goes
      // to the indexer (ADR-29), so securities['SPY'] is the security and a wrong name reads as null, like get(key) of a missing key
      inOperator: 'false', inUnknown: 'false', unknownMember: 'null', keys: 'ok:0', isArrayList: 'false', indexBracket: 'SPY', getByString: 'SPY',
      hasSecurity: 'true', spreadDictionary: '1', valuesArray: '1', constructorName: 'Equity', symbolProps: 'SPY/usa/Equity/1998-01-02',
      dateIsDate: 'true', timeSpanType: 'TimeSpan', enumValue: '2:number', staticConst: 'usa:string', nullReturn: 'false',
      sliceInstance: 'true', barsType: 'TradeBars', sameBarTwice: 'true',
    });
    expect(checks.barString).toMatch(/^SPY: O: \d+\.\d+ H: \d+\.\d+ L: \d+\.\d+ C: \d+\.\d+ V: \d+$/);
    expect(checks.barJson).toMatch(/^ok:\{"Volume":\d+,"Open":\d+\.\d+,"High":/);
    expect(checks.orderEventString).toMatch(/^1: OrderId: 1 \(BrokerId: 1\) Filled Market order for 1 unit/);
  }, 180_000);

  test('universe models workbench: the dollar volume selector, a scheduled selection lambda and a manual model side by side', async () => {
    const r = await runStrategy('UniverseModelsWorkbench');
    ok(r);
    expect(r.find(/^universes=/)).toBe('universes=1 types=FundamentalUniverseFactory'); // the selection models add theirs after initialize
    const end = r.find(/^end scheduled=/);
    // the scheduled lambda ran every day; the three sources add and remove together; the manual SPY stays
    expect(r.field(end, 'scheduled')).toBe('2014-03-25,2014-03-26,2014-03-27,2014-03-28');
    expect(end).toContain('changes=2014-03-25:+AIG,IWM,QQQ,SPY:- 2014-03-26:+AAPL,BAC:-AIG,QQQ 2014-03-27:+AIG,FB:-AAPL,BAC 2014-03-28:+BAC:-AIG ');
    expect(end).toContain('active=2014-03-25:AIG,IWM,QQQ,SPY 2014-03-26:AAPL,BAC,IWM,SPY 2014-03-27:AIG,FB,IWM,SPY 2014-03-28:BAC,FB,IWM,SPY ');
    expect(r.field(end, 'securities')).toBe('BAC,FB,IWM,SPY');
  }, 180_000);
  test('order edges workbench: zero and fractional quantities, unknown tickers, updating a filled order, cancelling twice, time in force', async () => {
    const r = await runStrategy('OrderEdgesWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      zeroQuantity: 'Invalid:-11', // OrderQuantityZero
      fractionalEquity: 'Filled:1', // the quantity is rounded to the lot size
      zeroLimitPrice: 'Submitted:0', // a zero limit price rests forever: accepted, never filled
      unsubscribedTicker: expect.stringMatching(/^error:No overload of QCAlgorithm\.MarketOrder accepts \(String, Double\) \(argument 1 \('MSFT'\) is the ticker of no subscribed security/), unsubscribedSymbol: 'ok:Invalid',
      lowercaseTicker: 'ok:Filled:IBM', stringHoldings: 'ok:1', historyByTicker: 'ok:3',
      updateFilled: 'Filled:true:InvalidOrderStatus',
      cancelTwice: 'true:false:RequestCanceled:0', // the second cancel is refused; the ticket's most recent response is the successful one
      timeInForce: 'DayTimeInForce:GoodTilDateTimeInForce',
      cancelOpenOrders: '4:4:cleanup', // every open order of the symbol, tagged with the reason
    });
    expect(r.find(/^end orders=/)).toBe('end orders=9 statuses=Canceled:5 Filled:4 open=0');
  }, 180_000);

  test('subscriptions workbench: the same ticker twice, a second resolution, extended hours without fill-forward, removing and re-adding a security', async () => {
    const r = await runStrategy('SubscriptionsWorkbench');
    ok(r);
    const checks = r.all(/^check /);
    expect(checks).toContain('check sameSecurity=true');
    expect(checks).toContain('check resolutionChange=Minute subscriptions=Hour,Minute,Minute'); // the security keeps its first resolution; each addEquity adds a subscription (trade and quote)
    expect(checks).toContain('check ibm leverage=3 fillForward=false,false extended=true,true');
    expect(checks).toContain('check bac normalization=TotalReturn');
    expect(checks).toContain('check count=3 total=7');
    const end = r.find(/^end spyBars=/);
    // IBM with extended hours gets the pre-market bars (and no fill-forward), BAC stops the day it is removed and comes back as the same symbol
    expect(end).toContain('spyBars=780 ibmBars=877 preMarket=48 bacBars=510 barsAfterRemoval=0');
    expect(end).toContain('removedAt=2013-10-07T12:00:00.000Z removed=true stillListed=true active=BAC,IBM,SPY');
    expect(end).toContain('readdedAt=2013-10-08T10:00:00.000Z same=true active=IBM,SPY');
  }, 180_000);

  test('custom indicator workbench: TypeScript indicators on Indicator and TradeBarIndicator, warm-up through warmUpPeriod, reset, composition, a shadowed base property', async () => {
    const r = await runStrategy('CustomIndicatorWorkbench');
    ok(r);
    // without warmUpPeriod LEAN cannot warm the indicator up (and says so); with it the JS indicator is warmed from history like LEAN's SMA
    expect(r.find(/^warmed without period/)).toBe('warmed without period isReady=false samples=0 computed=0');
    expect(r.find(/^warmable /)).toBe('warmable isReady=true samples=10 computed=10 value=145.9559 reference=145.9559 referenceSamples=10');
    expect(r.find(/^indicatorHistory /)).toBe('indicatorHistory count=21 last=145.9559');
    expect(r.find(/^types /)).toBe('types average=JsAverage managedName=js average isIndicator=true isIndicatorBase=true trueRangeIsBar=true');
    // a JS field named like a virtual property of the base (window vs WindowBase.Window) is taken as its override: the error says so
    expect(r.find(/^shadowing /)).toMatch(/^shadowing error: the member 'window' of the JS class JsShadowing overrides the managed property Indicator\.Window \(QuantConnect\.Indicators\.RollingWindow<QuantConnect\.Indicators\.IndicatorDataPoint>\) but holds a RollingWindow: rename the fi/); // cut at 220 characters by the fixture
    const days = r.all(/^eod /);
    expect(days).toHaveLength(2);
    // the JS average is updated once per minute bar (379 on the 7th: no bar at 9:30), tracks the manual average, the hourly one gets the consolidated bars
    expect(days[0]).toContain('average=145.0420 manual=145.0325 ready=true samples=379 computed=379 range=0.2421 rangeReady=true rangeComputed=379 trueRange=0.0865 trueRangeReady=true trueRangeComputed=379 hourly=145.3668 hourlySamples=6 smoothed=145.0722 smoothedReady=true updates=379');
    expect(r.find(/^after reset/)).toBe('after reset ready=false samples=0 resets=1 value=0');
    expect(days[1]).toContain('samples=390 computed=769');
  }, 180_000);

  test('data access workbench: every way of reading a Slice, ticks next to minute bars, quote bars, missing keys', async () => {
    const r = await runStrategy('DataAccessWorkbench');
    ok(r);
    const checks = r.all(/^check /);
    expect(checks).toContain('check first tick slice time=2013-10-07T09:30:00.072Z count=4 type=Trade price=135.78201988 quantity=268 exchange=ARCA time=2013-10-07T09:30:00.072Z barsInSlice=0 kinds=Quote,Trade');
    expect(checks).toContain('check first time=2013-10-07T09:30:00.072Z utc=2013-10-07T13:30:00.072Z hasData=true count=1 keys=IBM');
    expect(checks).toContain('check get(TradeBar)=SPY get(QuoteBar)=SPY');
    expect(checks).toContain('check bars=SPY quoteBars=SPY ticks=0');
    expect(checks).toContain('check get(symbol) type=TradeBar dataType=TradeBar period=1 endTime=2013-10-07T10:00:00.000Z time=2013-10-07T09:59:00.000Z isFillForward=false value=true');
    expect(checks).toContain('check containsKey=true/false bars.containsKey=false tryGet=true:TradeBar/false:none');
    expect(checks).toContain('check missing get=ok:null missing bars.get=ok:null default=ok:none securities=ok:null getValue=ok:null'); // get() of a missing key is null (dict.get), get(key, default) the default
    expect(checks).toContain('check values=TradeBar allData=2'); // values: one per symbol (the trade bar); allData: trade and quote bar
    expect(checks).toContain('check events splits=0 dividends=0 delistings=0 symbolChanged=0 marginInterest=0');
    expect(checks.find((c) => c.startsWith('check quote '))).toMatch(/^check quote bid=145\.0065\d+ ask=145\.0151\d+ close=145\.0108\d+ spread=0\.0086 lastBidSize=6361 lastAskSize=1157$/);
    expect(checks).toContain('check ticks in bar slice=false ticksSoFar=true');
    expect(r.find(/^end slices=/)).toBe('end slices=57850 ticks=132104 fillForward=0');
  }, 300_000);

  test('error messages workbench: a throw in every callback site reaches the user with the TypeScript location', async () => {
    const sites = {
      initialize: [/^During the algorithm initialization, the following exception has occurred: Error: boom in initialize/, /ErrorMessagesWorkbench\.ts:38:11/, /ErrorMessagesWorkbench\.initialize \(.*ErrorMessagesWorkbench\.ts:21:\d+\)/],
      scheduled: [/^Runtime Error: Error: boom in scheduled event/, /ErrorMessagesWorkbench\.ts:38:11/, /ErrorMessagesWorkbench\.ts:22:\d+/],
      indicator: [/^Runtime Error: Error: boom in indicator updated handler/, /ErrorMessagesWorkbench\.ts:23:\d+/],
      consolidator: [/^Runtime Error: Error: boom in consolidator handler/, /ErrorMessagesWorkbench\.ts:26:\d+/],
      onData: [/^Runtime Error: Error: boom in onData/, /ErrorMessagesWorkbench\.onData \(.*ErrorMessagesWorkbench\.ts:41:\d+\)/],
      typeError: [/^Runtime Error: Error: Cannot read properties of undefined \(reading 'property'\)/, /ErrorMessagesWorkbench\.ts:31:9/],
      nonError: [/^Runtime Error: Error: non-Error value thrown: \{"code":42,"text":"a thrown object"\}/],
    };
    for (const [site, patterns] of Object.entries(sites)) {
      const r = await runStrategy('ErrorMessagesWorkbench', { throwIn: site });
      expect(r.runtimeError, site).not.toBeNull();
      expect(r.summary.hasRuntimeError, site).toBe(true);
      const message = String(r.runtimeError.Message).replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');
      for (const p of patterns) expect(message, `${site}: ${message}`).toMatch(p);
      expect(r.find(/^end site=/), site).toBeUndefined(); // the algorithm stopped
    }
    // a negative history request is not an error (LEAN returns no data)
    const r = await runStrategy('ErrorMessagesWorkbench', { throwIn: 'managed' });
    ok(r);
    expect(r.find(/^end site=/)).toBe('end site=managed');
  }, 600_000);
  test('charting workbench: every plot form, typed series with a Color and a marker, candlesticks, plotIndicator, the charts of the result', async () => {
    const r = await runStrategy('ChartingWorkbench');
    ok(r);
    expect(r.find(/^check addChartTwice=/)).toBe('check addChartTwice=ok:ok'); // a second chart of the same name is ignored
    expect(r.find(/^end plots=/)).toBe('end plots=26'); // every 30 minutes over two days
    const result = JSON.parse(fs.readFileSync(path.join(r.outputDir, 'ChartingWorkbench.json'), 'utf8'));
    const series = (chart) => Object.fromEntries(Object.entries(result.charts[chart].series).map(([k, v]) => [k, { type: v.seriesType, points: v.values.length, unit: v.unit, color: v.color, marker: v.scatterMarkerSymbol }]));
    expect(series('Workbench')).toEqual({
      Close: { type: 0, points: 26, unit: '$', color: '', marker: 'none' },
      Volume: { type: 3, points: 26, unit: '', color: '', marker: 'none' },
      Marks: { type: 1, points: 4, unit: '$', color: '#FF0000', marker: 'triangle' }, // Color.Red and ScatterMarkerSymbol.Triangle
      Candles: { type: 2, points: 26, unit: '$', color: undefined, marker: undefined }, // a CandlestickSeries fed with bars
    });
    expect(series('Indicators')).toEqual({ 'SMA(10,SPY_min)': { type: 0, points: 780, unit: '$', color: '', marker: 'none' }, 'EMA(10,SPY_min)': { type: 0, points: 780, unit: '$', color: '', marker: 'none' } });
    expect(series('RSI')['RSI(14,Wilders,SPY_min)'].points).toBe(766); // 14 bars of warm-up
    expect(Object.keys(series('Several')).sort()).toEqual(['EMA(10,SPY_min)', 'SMA(10,SPY_min)']);
    expect(series('Named')).toEqual({ sma: { type: 0, points: 26, unit: '$', color: '', marker: 'none' } });
    expect(series('Strategy Equity').Quick.points).toBe(26); // plot(name, value) lands in the Strategy Equity chart, as in LEAN
  }, 180_000);
  test('callbacks workbench: every hook of QCAlgorithm, counted and ordered, with a split, a security added and removed mid-run', async () => {
    const r = await runStrategy('CallbacksWorkbench');
    ok(r);
    // 24 hourly slices after the one daily warm-up bar; the framework hooks fire on every slice (27 = 24 + warm-up + the two
    // midnight auxiliary slices); the parameterless OnEndOfDay() is not called once OnEndOfDay(Symbol) is overridden, as in C#
    expect(r.find(/^counts /)).toBe('counts onData=24 onData(warmup)=1 onEndOfAlgorithm=1 onEndOfDay=5 onFrameworkData=27 onFrameworkSecuritiesChanged=3 onOrderEvent:Filled=1 onOrderEvent:Submitted=1 onSecuritiesChanged=3 onSplits=2 onWarmupFinished=1 scheduled=1');
    expect(r.find(/^firstDay /)).toBe('firstDay 2014-06-05 order=onSecuritiesChanged>onFrameworkSecuritiesChanged>onFrameworkData>onEndOfDay>onData>onData(warmup)>onFrameworkData');
    expect(r.find(/^endOfDay /)).toBe('endOfDay 2014-06-05:AAPL 2014-06-06:AAPL 2014-06-09:AAPL 2014-06-09:IBM 2014-06-10:AAPL');
    expect(r.find(/^warmupFinishedAt=/)).toBe('warmupFinishedAt=2014-06-06T00:00:00.000Z firstDataAt=2014-06-06T00:00:00.000Z');
    expect(r.all(/^changes /)).toEqual([
      'changes 2014-06-05T00:00:00.000Z +AAPL - count=1',
      'changes 2014-06-09T11:00:00.000Z +IBM - count=1',
      'changes 2014-06-10T11:00:00.000Z + -IBM count=1',
    ]);
    // the 7:1 split: a warning the day before, the split at midnight of the 9th; the slice and the hook see the same event
    expect(r.all(/^onSplits /)).toEqual([
      'onSplits AAPL Warning factor=0.1428572 price=647.35 at 2014-06-06T00:00:00.000Z holdings=0@0',
      'onSplits AAPL SplitOccurred factor=0.1428572 price=645.57 at 2014-06-09T00:00:00.000Z holdings=69@92.85718',
    ]);
    expect(r.all(/^slice split /)).toEqual(['slice split Warning factor=0.1428572 price=647.35 at 2014-06-06T00:00:00.000Z', 'slice split SplitOccurred factor=0.1428572 price=645.57 at 2014-06-09T00:00:00.000Z']);
  }, 180_000);

  test('universe data workbench: ETF constituents by weight, a universe from a custom data type, Universe.unchanged', async () => {
    const r = await runStrategy('UniverseDataWorkbench');
    ok(r);
    expect(r.all(/^check /)).toEqual(['check etfUniverse=ETFConstituentsUniverseFactory settings=Daily', 'check customUniverse=FuncUniverse universes=3']);
    // the constituents file of a date is selected the next day; 503 rows both days, the same five on top
    expect(r.find(/^etf /)).toBe('etf 2020-12-01:503:AAPL,MSFT,AMZN,FB,GOOGL 2020-12-02:503:AAPL,MSFT,AMZN,FB,GOOGL');
    // one row per selection, the row whose end time is the selection day; FB alone returns Universe.unchanged
    expect(r.find(/^custom /)).toBe('custom 2020-11-30:1:IBM|GOOG@2020-11-30 2020-12-01:1:IBM|GOOG@2020-12-01 2020-12-02:1:IBM|FB@2020-12-02 2020-12-03:1:FB@2020-12-03');
    expect(r.all(/^changes /)).toEqual(['changes 2020-11-30 +GOOG,IBM,SPY -', 'changes 2020-12-01 +AAPL,AMZN,FB,GOOGL,MSFT -', 'changes 2020-12-02 + -GOOG']);
    expect(r.find(/^end active=/)).toBe('end active=AAPL,AMZN,FB,GOOGL,IBM,MSFT,SPY universes=3 members=ETFConstituentsUniverseFactory:5 FuncUniverse:2 UserDefinedUniverse:1');
  }, 180_000);

  test('dates workbench: Date construction and reading are the exchange clock under a New York host time zone', async () => {
    // the process is put on New York time before the engine starts; runEngineJob moves the engine host to UTC (ADR-31), so the
    // local getters and constructors of the fixture read the algorithm's clock, not a clock four hours behind
    const previous = process.env.TZ;
    process.env.TZ = 'America/New_York';
    let r;
    try { r = await runStrategy('DatesWorkbench'); } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
    ok(r);
    expect(r.find(/^host /)).toBe('host offsetMinutes=0 start=2013-10-07T00:00:00.000Z end=2013-10-08T23:59:59.999Z timeZone=America/New_York');
    // a local-time constructor is the same midnight as Date.UTC on the UTC host; the date rule fires on the 8th
    expect(r.find(/^localCtor /)).toBe('localCtor iso=2013-10-08T00:00:00.000Z asDateRule=ok');
    expect(r.all(/^scheduled\(/)).toEqual(['scheduled(localCtor) fired at 2013-10-08T10:30:00.000Z', 'scheduled(utcCtor) fired at 2013-10-08T10:31:00.000Z', 'scheduled(numbers) fired at 2013-10-08T10:32:00.000Z']);
    // history by two dates: both constructions ask for 10:00..11:00 of the wall clock
    expect(r.find(/^history /)).toBe('history utc=60:2013-10-04T10:00:00.000Z..2013-10-04T11:00:00.000Z local=60:2013-10-04T10:00:00.000Z..2013-10-04T11:00:00.000Z');
    // the clock reads the same through the UTC and the local getters; utcTime is the New York clock plus four hours
    expect(r.find(/^time iso=/)).toBe('time iso=2013-10-07T15:00:00.000Z utc=1/15:0 local=1/15:0 utcTime=2013-10-07T19:00:00.000Z bar.endTime=2013-10-07T15:00:00.000Z');
    expect(r.find(/^roundTrip /)).toBe('roundTrip equals=true dayOfWeek=Monday managedDayOfWeek=Tuesday');
    expect(r.find(/^strings /)).toBe('strings ok:5 ok:5');
  }, 180_000);
  test('model errors workbench: a throw inside a fee model, an alpha model, a data reader, a universe selector, a security initializer, a benchmark', async () => {
    const checks = {
      // the fee model is first called by the buying power check: the transaction handler catches the throw, reports it as an
      // error and invalidates the order; the algorithm goes on
      fee: { completes: true, errors: [/^Order Error: id: 1, Error executing margin models: Error: boom in fee model/], end: 'end site=fee rows=none invested=false' },
      alpha: { completes: false, runtime: [/^Runtime Error: Error: boom in alpha model/, /ExplodingAlpha\.update \(.*ModelErrorsWorkbench\.ts:17:11\)/] },
      // one bad row stops the backtest (LEAN's ReaderErrorDetected is a runtime error), naming the line and the TypeScript location
      reader: { completes: false, runtime: [/Error invoking ROWS\.RowData data reader\. Line: 2013-10-07,bad Error: Error: boom in reader at 2013-10-07/, /RowData\.reader \(.*ModelErrorsWorkbench\.ts:27:32\)/] },
      // the synchronizer catches the selector and sets the runtime error; the loop ends and OnEndOfAlgorithm still runs
      selector: { completes: false, runtime: [/^Runtime Error: Error: boom in universe selector/, /ModelErrorsWorkbench\.ts:56:13/], end: 'end site=selector rows=none invested=false' },
      initializer: { completes: false, runtime: [/^During the algorithm initialization, the following exception has occurred: Error: boom in security initializer for SPY/, /ModelErrorsWorkbench\.ts:47:13/] },
      benchmark: { completes: false, runtime: [/^Runtime Error: Error: boom in benchmark/, /ModelErrorsWorkbench\.ts:53:13/] },
    };
    for (const [site, expected] of Object.entries(checks)) {
      const r = await runStrategy('ModelErrorsWorkbench', { throwIn: site });
      if (expected.completes) {
        ok(r);
        for (const p of expected.errors) expect(r.errors.find((e) => p.test(e)), `${site}: ${r.errors.join(' | ')}`).toBeDefined();
      } else {
        expect(r.runtimeError, site).not.toBeNull();
        expect(r.summary.hasRuntimeError, site).toBe(true);
        const message = String(r.runtimeError.Message).replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, '');
        for (const p of expected.runtime) expect(message, `${site}: ${message}`).toMatch(p);
      }
      if (expected.end) expect(r.find(/^end site=/), site).toBe(expected.end);
      else expect(r.find(/^end site=/), site).toBeUndefined();
    }
    const r = await runStrategy('ModelErrorsWorkbench', { throwIn: 'none' });
    ok(r);
    expect(r.find(/^end site=/)).toBe('end site=none rows=none invested=true');
  }, 600_000);

  test('symbols workbench: creating, parsing and comparing symbols, identity against equality, JS and API collections', async () => {
    const r = await runStrategy('SymbolsWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      equity: 'SPY|SPY R735QTJ8XC9X|Equity|usa|1998-01-02',
      createdEqualsSubscribed: 'true:true:true:true', // equal by value and, interned by the bridge, the same proxy
      parsed: 'ok:SPY|true|true',
      option: 'SPY   140118C00170000|Option|Call|170|2014-01-18|American|underlying=SPY|hasUnderlying=true|canonical=false',
      canonicalOption: '?SPY|true|1899-12-30|true',
      future: 'ES20Z13|ES|cme|2013-12-20|canonical=false',
      crypto: 'BTCUSD|coinbase|Crypto',
      strings: 'SPY|SPY|{"value":"SPY","id":"SPY R735QTJ8XC9X","permtick":"SPY"}|16',
      bySid: 'ok:SPY', byTicker: 'ok:SPY', containsKeyString: 'true:false',
      // a JS Map or Set keyed by symbol proxies works by identity, which interning makes equality for a symbol of the same
      // security and ticker (Symbol.create, the constructor, a subscription all give the one proxy); a renamed symbol is
      // another proxy, key by symbol.id.toString() to follow a security across a rename
      mapKeys: 'proxy:true/true string:true', setSize: '1',
      apiLookup: 'true:true:SPY', comparison: 'true:0:true', empty: 'true:NONE:true',
    });
    expect(checks.fromString).toMatch(/^error:Symbol must not contain the characters '\|' or ' '/); // a SID string is not a ticker
    // a getter that throws surfaces LEAN's own message (StrikePrice of an equity identifier), not reflection's wrapper
    expect(checks.sidFields).toBe('true:error:StrikePrice is only defined for SecurityType.Option, SecurityType.FutureOption, and SecurityType.IndexOption:error:OptionRight is only defined for SecurityType.Option, SecurityType.FutureOption, and SecurityType.IndexOption');
    expect(checks.sidFields).not.toContain('target of an invocation');
  }, 180_000);

  test('brokerage models workbench: LEAN models by name, a TypeScript brokerage model refusing orders and updates, message handlers', async () => {
    const r = await runStrategy('BrokerageModelsWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      ib: 'InteractiveBrokersBrokerageModel|InteractiveBrokersFeeModel|Margin|leverage=2|freeBuyingPower=0',
      ibMoc: 'ok:true:none',
      custom: 'StrictBrokerageModel|ConstantFeeModel|handler=CountingMessageHandler',
      ibmFee: 'ConstantFeeModel', // a security added after the model goes through the model's fee model
      small: 'Filled:fee=2.5',
      large: 'Invalid:BrokerageModelRefusedToSubmitOrder:BrokerageModel declared unable to submit order: [2] Warning - Code: TooLarge - orders over 100 shares are refused (150)',
      updateImmediate: 'false:None', // update() returns before the handler processes the request
      cancelImmediate: 'false:None:null',
      updateProcessed: 'true:BrokerageModelRefusedToUpdateOrder:OrderID: 3 Warning - Code: NoUpdates - this brokerage does not update orders:quantity=10:status=Canceled',
      cancelProcessed: 'false:None:null', // the cancel after the refused update went through
      seen: 'SPY:50|SPY:150|SPY:10',
      defaultHandler: 'DefaultBrokerageMessageHandler',
      handlerMessages: 'Information:Manual',
    });
    expect(checks.coinbase).toMatch(/^ok:CoinbaseBrokerageModel:false:NotSupported:The CoinbaseBrokerageModel does not support Equity security/);
    expect(r.errors).toContain('BrokerageModel declared unable to submit order: [2] Warning - Code: TooLarge - orders over 100 shares are refused (150)');
    expect(r.errors).toContain('Brokerage Warning: a warning through the default handler');
    expect(r.errors).toContain('OrderID: 3 Warning - Code: NoUpdates - this brokerage does not update orders');
  }, 180_000);
  test('setup edges workbench: tickers without data, impossible dates, an unknown market, a EUR account, long warm-up, benchmarks and resolutions', async () => {
    const run = (edge) => runStrategy('SetupEdgesWorkbench', { edge });
    let r = await run('noData');
    ok(r); // a ticker the data folder does not know is subscribed and simply never delivers
    expect(r.find(/^end edge=/)).toBe('end edge=noData slices=780 first=2013-10-07T09:31:00.000Z last=2013-10-08T16:00:00.000Z warmedUp=true securities=SPY,ZZZZ');
    r = await run('endBeforeStart');
    expect(String(r.runtimeError?.Message)).toMatch(/Please select an algorithm end date greater than start date/);
    r = await run('unknownMarket');
    ok(r);
    expect(r.find(/^note addEquity=/)).toMatch(/^note addEquity=error:The specified market wasn't found in the markets lookup\. Requested: nyse\./);
    r = await run('accountCurrency');
    ok(r);
    expect(r.find(/^note currency=/)).toBe('note currency=EUR cashBook=EUR,USD total=0'); // the USD leg is worth nothing until EURUSD has a rate
    expect(r.find(/^note afterOrder /)).toMatch(/^note afterOrder cash=EUR:50000@1 USD:-\d+@0\.73\d+ holdings=\d+$/); // EURUSD was added for the conversion
    expect(r.field(r.find(/^end edge=/), 'securities')).toBe('EURUSD,SPY');
    r = await run('longWarmUp');
    ok(r); // 400 days of daily warm-up from the daily file, then the hourly bars
    expect(r.find(/^end edge=/)).toBe('end edge=longWarmUp slices=292 first=2012-09-04T16:00:00.000Z last=2013-10-08T16:00:00.000Z warmedUp=true securities=SPY');
    r = await run('futureStart');
    ok(r);
    expect(r.find(/^note setStartDate=/)).toMatch(/^note setStartDate=error:Date Invalid: Please select start date less than today/);
    r = await run('endPastData');
    ok(r); // the run goes to the end date through fill-forward of the last bar
    expect(r.find(/^end edge=/)).toBe('end edge=endPastData slices=7410 first=2013-10-07T09:31:00.000Z last=2013-10-31T16:00:00.000Z warmedUp=true securities=SPY');
    r = await run('benchmarkTicker');
    ok(r);
    expect(r.find(/^Warning: SetBenchmark\(IBM\)/)).toBe('Warning: SetBenchmark(IBM): no existing symbol found, benchmark security will be added with Equity type.');
    expect(r.find(/^note benchmark=/)).toBe('note benchmark=SecurityBenchmark securities=SPY'); // the benchmark security is internal
    r = await run('normalizationClash');
    ok(r);
    expect(r.find(/^note again=/)).toBe('note again=ok:Raw'); // the second addEquity returns the existing security with its first mode
    r = await run('badResolution');
    ok(r);
    expect(r.all(/^note /)).toEqual(['note forexTick=ok:Tick', 'note cryptoDaily=ok:Daily', 'note equitySecond=ok:Second']);
    expect(r.find(/^end edge=/)).toBe('end edge=badResolution slices=46800 first=2013-10-07T09:30:01.000Z last=2013-10-08T16:00:00.000Z warmedUp=true securities=BTCUSD,EURUSD,SPY');
  }, 900_000);

  test('runtime io workbench: parameters in every form; debug, log, error, console and runtime statistics out; quit', async () => {
    const r = await runStrategy('RuntimeIoWorkbench', { text: 'hello', count: '12', ratio: '0.5', unicode: 'caf\u00e9 \u4e2d\u6587', quitAtHour: '11' });
    ok(r);
    expect(r.find(/^params /)).toBe('params text=hello count=12:number ratio=0.5:number missing=null:true missingTyped=3 unicode=caf\u00e9 \u4e2d\u6587 keys=count,quitAtHour,ratio,text,unicode');
    expect(r.find(/^after setParameters /)).toBe('after setParameters text=replaced added=1 count=-1'); // setParameters replaces the whole dictionary
    // what debug() makes of non-strings: an integer has its own overload, the rest becomes text (JSON for a plain object)
    const debugs = r.debug.map((l) => l.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, ''));
    expect(debugs).toContain('42');
    expect(debugs).toContain('3.5');
    expect(debugs).toContain('true');
    expect(debugs).toContain('SPY');
    expect(debugs).toContain('{"a":1,"when":"now"}');
    expect(debugs).toContain('[1, 2.5]');
    expect(debugs).toContain('[x, y]');
    expect(debugs).toContain('[SPY, SPY]');
    expect(debugs).toContain('2013-10-07 09:31:00');
    expect(debugs.filter((l) => l === 'SPY').length).toBe(2); // the symbol and the security (Security.ToString is the symbol)
    expect(debugs.find((l) => /^SPY: O: \d+\.\d+ H: /.test(l))).toBeDefined(); // a TradeBar
    expect(debugs.find((l) => l.length >= 5000)).toBeDefined(); // a long line is not cut
    expect(debugs).toContain('unicode: \u00e9\u00e8 \u4e2d\u6587 \ud83d\ude80');
    expect(debugs.filter((l) => l === 'same line twice')).toHaveLength(1); // LEAN drops a debug line equal to the previous one
    expect(r.lines.filter((l) => l === 'a log line')).toHaveLength(1);
    expect(r.errors).toContain('a handled error line');
    expect(r.lines.some((l) => l.includes('console.log from the strategy'))).toBe(false); // console.log goes to the process output, not to the log
    // one line per minute until quit() at 11:00 (9:31 .. 10:59): all arrive, the messaging rate limit is a live-mode feature
    expect(debugs.filter((l) => /^line \d+$/.test(l))).toHaveLength(89);
    expect(r.errors.find((e) => /messaging has been rate limited/.test(e))).toBeUndefined();
    // quit() at 11:00 of the 7th stops the algorithm there
    const end = r.find(/^end quit=/);
    expect(end).toMatch(/^end quit=11 time=2013-10-07T1[01]:/);
    expect(end).toContain(' stats=another,custom stat customStat=2.5');
    expect(r.summary.status).toBe('Completed');
  }, 300_000);
  test('universe lifecycle workbench: per-symbol state, history warm-up on arrival, clean-up and liquidation on departure, the handle budget of a step', async () => {
    const r = await runStrategy('UniverseLifecycleWorkbench');
    ok(r);
    expect(r.all(/^2014-03-\d\d added /)).toEqual([
      '2014-03-25 added AAPL slices=10 fed=10 ready=true fast=17.13',
      '2014-03-25 added SPY slices=10 fed=10 ready=true fast=162.29',
      '2014-03-26 added IBM slices=10 fed=10 ready=true fast=144.31',
      '2014-03-27 added BAC slices=10 fed=10 ready=true fast=15.28',
      '2014-03-28 added AAPL slices=10 fed=10 ready=true fast=17.24', // back after a day out: a fresh state
    ]);
    expect(r.all(/^2014-03-\d\d removed /)).toEqual([
      '2014-03-26 removed SPY consolidated=0 bars=1 invested=false',
      '2014-03-27 removed AAPL consolidated=1 bars=2 invested=true',
      '2014-03-28 removed IBM consolidated=1 bars=2 invested=true',
    ]);
    expect(r.find(/^end states=/)).toBe('end states=AAPL,BAC consolidators=AAPL:0,BAC:1 held= orders=AAPL:2287:entered IBM:272:entered AAPL:-2287:left the universe IBM:-272:left the universe AAPL:2299:entered');
    // ~7000 Fundamental objects per daily slice: the step ends every 25000 new handles so that the sweep runs within the day
    expect(r.summary.createdProxies).toBeGreaterThan(50_000);
    expect(r.summary.liveHandles).toBeLessThan(30_000);
  }, 180_000);
  test('files workbench: a strategy reading its own files through __dirname and import.meta.url, a helper module with Node built-ins', async () => {
    const r = await runStrategy('FilesWorkbench');
    ok(r);
    expect(r.find(/^levels /)).toBe('levels dirname=2013-10-07:1,2013-10-08:2 meta=2013-10-07:1,2013-10-08:2');
    expect(r.find(/^locations /)).toBe('locations sameDir=true helperUrlIsFile=true helperUrlEndsWith=true filename=FilesWorkbench.ts metaFilename=FilesWorkbench.ts');
    expect(r.find(/^digest=/)).toBe('digest=b0e024513c2f cwdIsDir=true nodeVersion=true env=string');
    expect(r.find(/^exists=/)).toBe('exists=true missing=false');
  }, 180_000);

  test('insights workbench: insights by hand, the manager with JS predicates, active and expired, cancel, group, clear, the generated event', async () => {
    const r = await runStrategy('InsightsWorkbench');
    ok(r);
    expect(r.find(/^event /)).toBe('event isArray=true length=2 time=2013-10-07T14:00:00.000Z'); // GeneratedInsightsCollection.Insights is a C# array
    expect(r.find(/^day1 emitted /)).toBe('day1 emitted total=4 active=4 up=0.01/0.8/manual/0.5/1 groupId=true id=object');
    expect(r.find(/^day1 bySymbol /)).toBe('day1 bySymbol spy=2 down=1 hasActive=true/false');
    expect(r.find(/^day2 active=/)).toBe('day2 active=IBM:Up:5,SPY:Flat:5,SPY:Up:1 expired=IBM:Down total=4');
    expect(r.find(/^day2 scored=/)).toBe('day2 scored=none'); // no score function outside the alpha pipeline
    expect(r.find(/^day2 afterCancel /)).toBe('day2 afterCancel active=IBM spyClose=2013-10-08T13:59|2013-10-08T13:59'); // cancelled: closed at the cancel time
    // totalCount counts every insight ever added: removing the expired ones and clearing symbols do not lower it
    expect(r.find(/^day3 removedExpired=/)).toBe('day3 removedExpired=3 left=4 active=1');
    expect(r.find(/^day3 afterClear=/)).toBe('day3 afterClear=4');
    expect(r.find(/^end generated=/)).toBe('end generated=4 orders=0');
  }, 180_000);

  test('security state workbench: price and cache before the first bar, a seeded price, exchange hours, the holdings through a round trip', async () => {
    const r = await runStrategy('SecurityStateWorkbench');
    ok(r);
    expect(r.find(/^init /)).toBe('init price=0 hasData=false isTradable=true marketOpen=false exchangeOpen=false cacheData=true localTime=2013-10-07T00:00:00.000Z');
    expect(r.find(/^seeded /)).toBe('seeded price=167.5 open=167 high=168 close=167.5 volume=1000 hasData=true cacheType=TradeBar');
    expect(r.find(/^hours /)).toBe('hours nextOpen=2013-10-07T09:30:00.000Z nextClose=2013-10-07T16:00:00.000Z isOpenAt=true/false dateIsOpen=false');
    expect(r.find(/^firstBar /)).toBe('firstBar time=2013-10-07T09:31:00.000Z price=144.773077904 bid=144.773077904 ask=144.78172417 bidSize=5089 marketOpen=true exchangeOpen=true invested=false quantity=0 avg=0');
    // filled at the ask, one dollar of fees; the unrealized profit is against the last trade price
    expect(r.find(/^bought /)).toBe('bought invested=true quantity=100 avg=144.78172417 cost=14478.17 value=14477.31 fees=1 unrealized=-1.86 isLong=true absoluteQuantity=100 cash=85520.83');
    expect(r.find(/^noon /)).toBe('noon unrealized=64.71 percent=0.00447 price=145.447486652 lastTrade=0 totalUnrealized=64.71 holdingsValue=14544.75 equity=100065.58');
    expect(r.find(/^sold /)).toBe('sold invested=false quantity=0 realized=63.71 lastTrade=65.71 profit=65.71 fees=2 saleVolume=29022 avg=0 totalProfit=65.71 totalFees=2 cash=100063.71');
    expect(r.find(/^end price=/)).toBe('end price=144.755785372 hasData=true marketOpen=false exchangeOpen=false localTime=2013-10-07T16:00:00.000Z lastData=2013-10-07T16:00:00.000Z equity=100063.71');
  }, 180_000);
  test('modern syntax workbench: private fields and methods, static blocks, as-const enums, satisfies, override, WeakMap/WeakRef, structuredClone and JSON of proxies', async () => {
    const r = await runStrategy('ModernSyntaxWorkbench');
    ok(r);
    expect(r.find(/^setup /)).toBe('setup ready=true side=long step=1 describe=base SPY / built#1 weights=0.5/0.25 first=SPY rest=0');
    expect(r.find(/^cache /)).toBe('cache weakMap=cached weakRef=true optional=true nullish=none'); // a proxy is a stable object: WeakMap and WeakRef work
    // structuredClone of a proxy gives a hollow object (no own keys to copy), JSON.stringify the managed JSON
    expect(r.find(/^clone /)).toBe('clone structured=ok:object json=ok:{"value":"SPY","id":"SPY R735QTJ8XC9X","permtick":"SPY"} spread=ok:0 entries=ok:0 proto=Equity');
    expect(r.find(/^groupBy=/)).toBe('groupBy=Equity:2 at=SPY generic=SPY');
    expect(r.find(/^end side=/)).toBe('end side=short step=2 invested=true instances=1 tag=built#1');
  }, 180_000);

  test('async misuse workbench: timers, promises and async methods left behind run between steps, at the earliest at the next day', async () => {
    const r = await runStrategy('AsyncMisuseWorkbench');
    ok(r);
    // scheduled at 10:00 of the 7th; the step ends with the day, so the callbacks run with the clock at the last slice of the
    // 7th (16:00); the order they place outside the step is accepted, becomes a market-on-open and fills the next morning
    expect(r.find(/^end scheduledAt=/)).toBe('end scheduledAt=2013-10-07T10:00:00.000Z timer=timer time=2013-10-07T16:00:00.000Z utc=2013-10-07T20:00:00.000Z price=true order=status=Submitted id=1 promise=promise time=2013-10-07T16:00:00.000Z async=async time=2013-10-07T16:00:00.000Z log=ok:ok invested=true orders=1');
    expect(r.all(/^order 1 /)).toEqual(['order 1 Submitted at 2013-10-07T16:00:00.000Z tag=from a timer', 'order 1 Filled at 2013-10-08T09:31:00.000Z tag=from a timer']);
    expect(r.find(/^debug from a timer/)).toBe('debug from a timer at 2013-10-07T16:00:00.000Z');
    expect(r.lines).toContain('log from an async method');
  }, 180_000);
  test('step timers workbench: a timer armed in any step runs at that step\'s end, the first and the later ones alike', async () => {
    const r = await runStrategy('StepTimersWorkbench');
    ok(r);
    // five trading days, five steps; the timer of the fifth is still pending when the run ends (nothing after the last step runs it)
    expect(r.all(/^armed /).length).toBe(5);
    expect(r.find(/^end armed=/)).toBe('end armed=5 fired=2013-10-07@2013-10-07T16:00|2013-10-08@2013-10-08T16:00|2013-10-09@2013-10-09T16:00|2013-10-10@2013-10-10T16:00');
  }, 180_000);
  test('long run workbench: twenty years of daily bars for three symbols, indicators, weekly rebalancing, charts; the handles of a day do not pile up', async () => {
    const started = Date.now();
    const r = await runStrategy('LongRunWorkbench');
    ok(r);
    expect(r.find(/^end slices=/)).toBe('end slices=5589 rebalances=1096 orders=1656 equity=3669010 window=30 warmedUp=true');
    expect(r.summary.createdProxies).toBeGreaterThan(30_000);
    expect(r.summary.liveHandles).toBeLessThan(1_000);
    console.log(`long run: ${((Date.now() - started) / 1000).toFixed(1)} s, ${r.summary.createdProxies} proxies created, ${r.summary.liveHandles} live at the end`);
  }, 600_000);
  test('bridge bench workbench: microseconds per crossing, a baseline with loose upper bounds', async () => {
    const r = await runStrategy('BridgeBenchWorkbench');
    ok(r);
    const bench = Object.fromEntries(r.all(/^bench /).map((l) => { const m = /^bench (.+?) (\d+\.\d+) us\/op/.exec(l); return [m[1], Number(m[2])]; }));
    expect(Object.keys(bench)).toHaveLength(17);
    for (const [name, us] of Object.entries(bench)) console.log(`bench ${us.toFixed(2).padStart(7)} us  ${name}`);
    // the development machine: property reads 3-5 us, calls without arguments 6-8 us, calls with a Symbol or string argument
    // 13-20 us, a static factory 30 us; a CI runner is slower, so the bounds are an order of magnitude above a regression
    for (const [name, us] of Object.entries(bench)) expect(us, name).toBeLessThan(name.startsWith('static call') ? 600 : 300);
    expect(bench['method call, one handle (symbol.equals)']).toBeLessThan(20); // answered in JavaScript, no crossing
  }, 300_000);
  test('optionals workbench: undefined in the middle, null for a nullable, params arrays, every flag of history, consolidate with a tick type, target arrays', async () => {
    const r = await runStrategy('OptionalsWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      undefinedMiddle: '3|usa', // undefined takes the default, the leverage after it applies
      nullResolution: 'ok:Minute', // Resolution? takes null
      onDatesArray: 'ok:ok', everyParams: 'ok:ok', everyArray: 'ok:ok',
      historyFlags: 'ok:0', historyFlagsArray: 'ok:0', // one day back from Monday midnight is Sunday: no bars
      historyUndefinedFlags: 'ok:10',
      consolidateReturns: 'ok:MarketHourAwareConsolidator',
      targetsArray: 'ok:2', percentTarget: 'ok:PortfolioTarget:691', targetsTagged: 'ok:1', tagged: '1',
      liquidateTagged: 'ok:1', marketOrderProps: 'ok:Filled', limitUndefinedTag: 'ok:Submitted', invested: 'SPY',
    });
    expect(checks.nullNonNullable).toMatch(/^error:No overload of QCAlgorithm\.AddEquity accepts \(String, Double, String, null\)/); // null is not a bool
    expect(checks.tagInWrongPlace).toMatch(/^error:No overload of QCAlgorithm\.SetHoldings accepts \(HandleArray, Boolean, String\)/); // asynchronous comes before the tag
    expect(r.find(/^fired /)).toBe('fired array 2013-10-07|everyArray 2013-10-07|dates 2013-10-08|every 2013-10-08|dates 2013-10-09|every 2013-10-09');
    expect(r.find(/^end consolidated /)).toBe('end consolidated trade=21 quote=21 weekly=0 orders=6');
  }, 180_000);
  test('intraday custom data workbench: minute rows from the object store, time against endTime, dense and sparse, when each row reaches onData', async () => {
    const r = await runStrategy('IntradayCustomDataWorkbench');
    ok(r);
    expect(r.find(/^subscriptions /)).toBe('subscriptions pulse=Minute fillForward=false spanSparse=true'); // custom data is not filled forward by default
    // a row that sets only `time` is delivered at that time (its end time is the time); one that sets endTime a minute later arrives then
    expect(r.find(/^pulse rows /)).toBe('pulse rows 09:31 level=1 time=09:31 end=09:31 spyHere=true | 09:32 level=2 time=09:32 end=09:32 spyHere=true | 10:00 level=3 time=10:00 end=10:00 spyHere=true | 15:59 level=4 time=15:59 end=15:59 spyHere=true | 16:00 level=5 time=16:00 end=16:00 spyHere=true');
    expect(r.find(/^span rows /)).toBe('span rows 09:32 level=1 time=09:31 end=09:32 | 09:33 level=2 time=09:32 end=09:33 | 10:01 level=3 time=10:00 end=10:01 | 16:00 level=4 time=15:59 end=16:00 | 16:01 level=5 time=16:00 end=16:01');
    expect(r.find(/^end slicesWithPulse=/)).toBe('end slicesWithPulse=5 fillForwarded=0 pulsePrice=5 spanPrice=5');
  }, 180_000);

  test('default export workbench: the strategy class as the module default export', async () => {
    const r = await runStrategy('DefaultExportWorkbench');
    ok(r);
    expect(r.find(/^end bars=/)).toBe('end bars=7 class=DefaultExportWorkbench');
  }, 180_000);
  test('plain JavaScript entry files: an ES module (.mjs) with a named export and a CommonJS module (.cjs) with module.exports = Strategy', async () => {
    const es = await runStrategy('EsModuleWorkbench');
    ok(es);
    expect(es.find(/^end bars=/)).toBe('end bars=7 file=EsModuleWorkbench.mjs');
    const cjs = await runStrategy('CommonJsWorkbench');
    ok(cjs);
    expect(cjs.find(/^end bars=/)).toBe('end bars=7 inspect=Symbol(SPY) module=object');
  }, 240_000);
  test('option greeks workbench: a filtered chain, Greeks and a QuantLib price model, combos through OptionStrategies, exercise held and not held', async () => {
    const r = await runStrategy('OptionGreeksWorkbench');
    ok(r);
    const checks = Object.fromEntries(r.all(/^check /).map((l) => { const m = /^check (\w+)=(.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(checks).toMatchObject({
      canonical: 'true|GOOG|Option',
      chain: 'calls=12 expiry=2015-12-24 strikes=742.5/745/747.5/750/752.5/755 underlying=749.11',
      contractProps: '750|Call|American|true|780',
      security: 'ok:Option|750|0|100|GOOG',
      strategy: 'Bull Call Spread|legs=2|underlying=GOOG',
      comboTickets: '2|ComboMarket:2:Filled,ComboMarket:-2:Filled',
      orderWithAsync: 'ok:2', sellTickets: 'ok:2',
      exerciseNotHeld: 'ok:Invalid', exerciseHeld: 'ok:Filled', positions: '5',
    });
    expect(checks.greeks).toMatch(/^ok:\d\.\d\d\|iv=\d\.\d\d\|theo=\d+\.\d\d\|bid=1\|ask=1\.85$/); // the finite difference model prices the contract
    expect(checks.wrongLegOrder).toMatch(/^error:BearPutSpread: leg1Strike must be greater than leg2Strike/); // LEAN's own argument check reaches the strategy
    expect(r.find(/^events /)).toContain('Filled GOOG  151224C00742500 -1@0 Automatic Exercise. Underlying: 748.5400. Loss: -900 | Filled GOOG 100@742.5 Option Exercise');
    expect(r.find(/^end holdings=/)).toBe('end holdings=GOOG  151224C00742500:2,GOOG  151224C00750000:1,GOOG  151224C00755000:-3,GOOG  151224P00742500:1,GOOG  151224P00755000:-1,GOOG:100 orders=8 combos=6');
  }, 240_000);
  test('corporate actions workbench: the AAPL 7:1 split and a dividend on daily bars in Raw and Adjusted modes, the slice objects and callbacks, history across the split', async () => {
    const raw = await runStrategy('CorporateActionsWorkbench', { mode: 'raw' });
    ok(raw);
    expect(raw.find(/^mode /)).toBe('mode raw normalization=Raw sumOfDividends=0');
    // the dividend lands as cash; the split warning comes the day before with the holdings untouched; on the split day 100 shares
    // become 699 (the fraction of a share is paid in cash) and the average price divides by seven
    expect(raw.find(/^events /)).toBe('events bought 2014-05-01 at 591.48 | onDividends 1 | dividend 2014-05-08 3.29 ref=592.33 cash=941039.00 | onSplits Warning | split 2014-06-06 Warning factor=0.1428572 ref=647.35 qty=100 avg=592.89 price=647.35 | onSplits SplitOccurred | split 2014-06-09 SplitOccurred factor=0.1428572 ref=645.57 qty=699 avg=84.70 price=92.224322604');
    expect(raw.find(/^beforeSplit /)).toBe('beforeSplit qty=100 avg=592.89 value=64557 close=645.57');
    expect(raw.find(/^history /)).toBe('history 06-05:647.35,06-06:645.57,06-09:93.70,06-10:94.25 raw 06-05:647.35,06-06:645.57,06-09:93.70,06-10:94.25');
    expect(raw.find(/^end /)).toBe('end qty=699 avg=84.70 value=63805 price=91.28 cash=941131.20 profit=328');

    const adjusted = await runStrategy('CorporateActionsWorkbench', { mode: 'adjusted' });
    ok(adjusted);
    expect(adjusted.find(/^mode /)).toBe('mode adjusted normalization=Adjusted sumOfDividends=0');
    // adjusted bars: the split and the dividend are still announced in the slice, but holdings, cash and prices do not jump
    expect(adjusted.find(/^events /)).toMatch(/^events bought 2014-05-01 at 18\.93\d+ \| onDividends 1 \| dividend 2014-05-08 3\.29 ref=592\.33 cash=998101\.38 \| onSplits Warning \| split 2014-06-06 Warning factor=0\.1428572 ref=647\.35 qty=100 avg=18\.98 price=20\.83\d+ \| onSplits SplitOccurred \| split 2014-06-09 SplitOccurred factor=0\.1428572 ref=645\.57 qty=100 avg=18\.98 price=20\.77\d+$/);
    expect(adjusted.find(/^history /)).toBe('history 06-05:20.84,06-06:20.78,06-09:21.11,06-10:21.23 raw 06-05:647.35,06-06:645.57,06-09:93.70,06-10:94.25'); // the raw request ignores the subscription's mode
    expect(adjusted.find(/^end /)).toMatch(/^end qty=100 avg=18\.98 value=2056 price=20\.56\d+ cash=998101\.38 profit=-1$/);
  }, 240_000);
  test('time zone workbench: an algorithm in Tokyo, London and New York against New York data: time, utcTime, bar times, scheduled events, exchange hours', async () => {
    const tokyo = await runStrategy('TimeZoneWorkbench', { zone: 'tokyo' });
    ok(tokyo);
    // the algorithm day 2013-10-08 in Tokyo starts at 11:00 New York on the 7th: the first bar is the 10:59 bar of the 7th
    expect(tokyo.find(/^line init /)).toBe('line init time=10-08T00:00 utc=10-07T15:00 zone=Asia/Tokyo start=10-08T00:00 end=10-08T23:59');
    expect(tokyo.find(/^line firstBar /)).toBe('line firstBar time=10-08T00:00 utc=10-07T15:00 barTime=10-07T10:59 barEnd=10-07T11:00 sliceTime=10-08T00:00 sliceUtc=10-07T15:00');
    expect(tokyo.find(/^line exchange /)).toBe('line exchange open=true isOpenNow=true localTime=10-07T11:00 nextClose=10-07T16:00');
    // at(10, 0) is Tokyo time; at(10, 0, NewYork) and the market-relative rules follow New York; end of day is the exchange's
    expect(tokyo.find(/^fired /)).toBe('fired midnight 10-08T00:00 | endOfDay SPY 10-08T04:50 | close-1 10-08T04:59 | at10 10-08T10:00 | open+1 10-08T22:31 utc=10-08T13:31 | at10NY 10-08T23:00 utc=10-08T14:00 | midnight 10-09T00:00');
    expect(tokyo.find(/^end /)).toBe('end time=10-09T00:00 utc=10-08T15:00');

    const london = await runStrategy('TimeZoneWorkbench', { zone: 'london' });
    ok(london);
    expect(london.find(/^line init /)).toBe('line init time=10-08T00:00 utc=10-07T23:00 zone=Europe/London start=10-08T00:00 end=10-08T23:59'); // set by name
    expect(london.find(/^line firstBar /)).toBe('line firstBar time=10-08T14:31 utc=10-08T13:31 barTime=10-08T09:30 barEnd=10-08T09:31 sliceTime=10-08T14:31 sliceUtc=10-08T13:31');
    expect(london.find(/^fired /)).toBe('fired midnight 10-08T00:00 | at10 10-08T10:00 | open+1 10-08T14:31 utc=10-08T13:31 | at10NY 10-08T15:00 utc=10-08T14:00 | endOfDay SPY 10-08T20:50 | close-1 10-08T20:59');
    expect(london.find(/^end /)).toBe('end time=10-08T21:00 utc=10-08T20:00');

    const newYork = await runStrategy('TimeZoneWorkbench', { zone: 'newyork' });
    ok(newYork);
    expect(newYork.find(/^line init /)).toBe('line init time=10-08T00:00 utc=10-08T04:00 zone=America/New_York start=10-08T00:00 end=10-08T23:59');
    expect(newYork.find(/^fired /)).toBe('fired midnight 10-08T00:00 | open+1 10-08T09:31 utc=10-08T13:31 | at10 10-08T10:00 | at10NY 10-08T10:00 utc=10-08T14:00 | endOfDay SPY 10-08T15:50 | close-1 10-08T15:59');
    expect(newYork.find(/^end /)).toBe('end time=10-08T16:00 utc=10-08T20:00');
  }, 300_000);
  test('settlement workbench: a TypeScript settlement model handed out by a brokerage model subclass, applyFunds and scan through the parameter objects; LEAN delayed settlement on a cash account', async () => {
    const custom = await runStrategy('SettlementWorkbench', { mode: 'custom' });
    ok(custom);
    expect(custom.all(/^line /)).toEqual([
      'line model CustomSettlementModel cash=10000',
      'line applied 2013-10-07 cash=10101 unsettled=null',
      'line scan before=10101 after=10000',
    ]);
    expect(custom.find(/^end /)).toBe('end cash=10000.00 unsettled=0.00 orders=0');
    const delayed = await runStrategy('SettlementWorkbench', { mode: 'delayed' });
    ok(delayed);
    expect(delayed.find(/^line model /)).toBe('line model DelayedSettlementModel cash=10000');
    // the sale's proceeds sit in the unsettled cash book for a day
    expect(delayed.find(/^line 2013-10-09 /)).toBe('line 2013-10-09 cash=5075.42 unsettled=4874.66 unsettledCashBook=4874.66 invested=false');
    expect(delayed.find(/^line 2013-10-10 /)).toBe('line 2013-10-10 cash=9950.08 unsettled=0.00 unsettledCashBook=0.00 invested=false');
    expect(delayed.find(/^end /)).toBe('end cash=9950.08 unsettled=0.00 orders=2');
  }, 240_000);

  test('slice types workbench: slice.get(TradeBar)/get(QuoteBar)/get(Tick), allData; consolidators registered three ways and removed one by one', async () => {
    const r = await runStrategy('SliceTypesWorkbench');
    ok(r);
    expect(r.find(/^line registered /)).toBe('line registered name=close(SPY_min) identity=close(SPY_min) count=3 types=IdentityDataConsolidator`1/IdentityDataConsolidator`1/HourQuoteConsolidator');
    expect(r.find(/^line types /)).toBe('line types trades=TradeBars bar=TradeBar close=144.773077904 quote=QuoteBar getBySymbol=TradeBar ticks=0 hasTradeBars=true');
    expect(r.find(/^line before /)).toBe('line before identity=143.078409768 updates=780 customEmitted=13 count=3');
    expect(r.all(/^line removed /)).toEqual(['line removed 0 count=2 expected=2', 'line removed 1 count=1 expected=1', 'line removed 2 count=0 expected=0']);
    expect(r.find(/^end typed=/)).toBe('end typed={"trade":780,"quote":780,"tradeKeys":780,"allData":1560,"byString":780}');
  }, 180_000);
  test('universe ids workbench: a selection function answering with security identifier strings, tickers, a mix, or Symbols; the empty selection at the start date', async () => {
    for (const mode of ['ids', 'tickers', 'mixed', 'symbols']) {
      const r = await runStrategy('UniverseIdsWorkbench', { mode });
      ok(r);
      expect(r.find(/^line empty /), mode).toBe('line empty 2014-03-24'); // the coarse rows of a date arrive at the next midnight
      expect(r.find(/^line first /), mode).toBe('line first 2014-03-25 SPY=SPY R735QTJ8XC9X,IWM=IWM RV0PWMLXVHPH,QQQ=QQQ RIWIV7K5Z9LX');
      expect(r.find(/^end /), mode).toBe(`end mode=${mode} selections=2 added=IWM:IWM RV0PWMLXVHPH,QQQ:QQQ RIWIV7K5Z9LX,SPY:SPY R735QTJ8XC9X`);
    }
  }, 300_000);
  test('daily mixed workbench (LEAN DailyAlgorithm): a year of daily SPY next to hourly IBM, indicators by ticker with a moving average type and Field selectors, tryGetValue for the missing bar', async () => {
    const r = await runStrategy('DailyMixedWorkbench');
    ok(r);
    expect(r.find(/^end /)).toBe('end firstReady=2013-02-20 noIbm=7 actions=147 orders=80 ibm=172 macd=2.4806 signal=2.2920 ema=136.6904 emaSamples=1755');
  }, 180_000);

  test('regression channel workbench (LEAN RegressionChannelAlgorithm): a daily indicator on a minute subscription, a chart built up front, plots from onEndOfDay', async () => {
    const r = await runStrategy('RegressionChannelWorkbench');
    ok(r);
    expect(r.find(/^end /)).toBe('end ready=true upper=148.50 lower=146.75 slope=2.0448 plots={"buy":1,"sell":1,"upper":10} orders=2 qty=-688 series=Buy:Scatter,LowerChannel:Line,Regression:Line,Sell:Scatter,UpperChannel:Line');
  }, 180_000);
  test('hook styles workbench: an arrow-function field, a hook on the instance, hooks inherited from two base classes, the C# and Python spellings of a hook; console output next to this.log/error', async () => {
    const r = await runStrategy('HookStylesWorkbench');
    ok(r);
    expect(r.all(/^note /)).toEqual([
      'note OnSecuritiesChanged(pascal) added=1',
      'note on_end_of_day(grandparent) SPY 2013-10-04', // the warm-up day
      'note warmupFinished(instance)',
      'note orderEvent(parent) Submitted', // a market order fills inside marketOrder() in a backtest, before onData goes on
      'note orderEvent(parent) Filled',
      'note onData(arrow) ordered at 10:00',
      'note on_end_of_day(grandparent) SPY 2013-10-07',
    ]);
    expect(r.find(/^end /)).toBe('end notes=7 orders=1');
    expect(r.lines.some((l) => l === 'this.log from initialize')).toBe(true); // the log file, without the time stamp
    expect(r.errors.some((l) => /this\.error from initialize/.test(l))).toBe(true);
  }, 180_000);
  test('round 113: the loader reports a class field that hides a QCAlgorithm member in the job log when the field is a hole (undefined, a value), not when it is a function (an arrow-function hook is the hook)', async () => {
    // three function fields named like hooks (onData, onWarmupFinished, OnSecuritiesChanged): they are the hooks, and the
    // warning used to say, on stdout, that calling them "will fail with ... is not a function", which is false for a function
    const hooks = await runStrategy('HookStylesWorkbench');
    ok(hooks);
    expect(hooks.log.filter((l) => /hides the QCAlgorithm/.test(l))).toEqual([]);
    const r = await runStrategy('ShadowedFieldWorkbench');
    ok(r);
    // the fields that are holes are reported in the job's log (the deployment's log.txt), one line each
    expect(r.log.filter((l) => /hides the QCAlgorithm/.test(l)).sort()).toEqual([
      expect.stringMatching(/^Error: quantlean: the field 'sma' of ShadowedFieldWorkbench \(ShadowedFieldWorkbench\.ts\) hides the QCAlgorithm method sma\(\): calling this\.sma\(\.\.\.\) will fail/),
      expect.stringMatching(/^Error: quantlean: the field 'time' of ShadowedFieldWorkbench \(ShadowedFieldWorkbench\.ts\) hides the QCAlgorithm property time: this\.time will read the field/),
    ]);
    expect(r.find(/^time is /)).toBe('time is the field (undefined); utcTime 2013-10-07');
    expect(r.find(/^eod from/)).toBe('eod from the arrow-function field SPY');
    expect(r.find(/^end /)).toBe('end ready=true');
  }, 180_000);
  test('second resolution workbench: a day of SPY seconds next to minute IBM, a 15-second consolidator, a 30-second schedule, a fill at second resolution', async () => {
    const r = await runStrategy('SecondResolutionWorkbench');
    ok(r);
    // a two-minute warm-up by span before Monday midnight finds no data: the indicator starts cold at 09:30:01
    expect(r.find(/^first /)).toBe('first 09:30:01 smaReady=false samples=1 secondBar=1s 09:30:00-09:30:01');
    expect(r.find(/^fill /)).toBe('fill ordered 10:00:00 filled 14:00:00Z at 145.015173352 spyPrice=145.015173352 status=Filled');
    // 23400 second slices; the minute symbol is filled forward into every one of them; every(30s) runs from midnight to the close
    expect(r.find(/^end /)).toBe('end {"slices":23400,"spy":23400,"spyQuotes":23400,"ibm":23400,"ibmFillForward":23010,"consolidated":1560,"scheduled":1921,"warmup":0} sma=144.8405');
  }, 180_000);
  test('history every bar workbench: history(100) on each of 390 minute bars read four ways; the same mean, a throughput floor', async () => {
    for (const mode of ['toArray', 'iterate', 'slices', 'indicator']) {
      const r = await runStrategy('HistoryEveryBarWorkbench', { mode });
      ok(r);
      const end = r.find(/^end /);
      expect(end, mode).toMatch(new RegExp(`^end mode=${mode} calls=390 served=39000 lastMean=145\\.2904 seconds=\\d+\\.\\d barsPerSecond=\\d+$`));
      expect(Number(r.field(end, 'barsPerSecond')), `${mode}: ${end}`).toBeGreaterThan(1500); // about 7000 here; a floor against a regression, not a benchmark
    }
  }, 600_000);
  test('share class split workbench: the Google share class split of April 2014 on daily data, the ticker against the identifier, the events, a position carried across', async () => {
    const r = await runStrategy('ShareClassSplitWorkbench');
    ok(r);
    // addEquity('GOOG') resolves by the map file named goog.csv, whose identifier is the first ticker in it (GOOCV); 'GOOCV' is the same security
    expect(r.find(/^init /)).toBe('init goog value=GOOG sid=GOOCV VP83T1ZUHROL sidTicker=GOOCV | goocv value=GOOG sid=GOOCV VP83T1ZUHROL sidTicker=GOOCV');
    expect(r.all(/^(hook|slice) /)).toEqual([
      'hook GOOG->GOOCV',
      'slice 2014-03-27 GOOG -> GOOCV symbol=GOOCV sameKey=true securityTicker=GOOG holdings=0',
      'hook GOOCV->GOOG',
      'slice 2014-04-03 GOOCV -> GOOG symbol=GOOG sameKey=true securityTicker=GOOG holdings=10',
    ]);
    expect(r.find(/^end /)).toBe('end googValue=GOOG googSecurityTicker=GOOG byNew=false byOld=true bars={"goog":11,"goocv":11} qty=10');
    expect(r.find(/^history /)).toBe('history 11 GOOCV:2014-03-27:556.60700977 .. GOOG:2014-04-10:539.49322165'); // the bars carry the ticker of their day
  }, 180_000);
  test('api sweep workbench: every property, field, argument-less query and Symbol query of 31 objects a strategy holds, read through the bridge', async () => {
    const r = await runStrategy('ApiSweepWorkbench');
    ok(r);
    const totals = JSON.parse(r.find(/^end /).slice(4));
    expect(totals.bridgeErrors, r.all(/^bridge /).join('\n')).toBe(0);
    expect(totals.objects).toBe(31);
    expect(totals.members).toBeGreaterThan(480);
    // what throws is LEAN's own rule: option-only members of an equity's symbol and identifier
    expect(r.all(/^lean /).map((l) => l.replace(/: .*/, ''))).toEqual(['lean symbol.canonical', 'lean securityIdentifier.optionRight', 'lean securityIdentifier.optionStyle', 'lean securityIdentifier.strikePrice', 'lean securityIdentifier.underlying']);
    expect(r.find(/^sweep algorithm/)).toMatch(/^sweep algorithm\(QCAlgorithm\): ok=\d+ lean=0 bridge=0$/);
  }, 180_000);
  test('api sweep over derivatives: option chains, contracts, Greeks, option and future securities, a strategy, a crypto pair and its cash, read through the bridge', async () => {
    const r = await runStrategy('ApiSweepDerivativesWorkbench');
    ok(r);
    const totals = JSON.parse(r.find(/^end /).slice(4));
    expect(totals.bridgeErrors, r.all(/^bridge /).join('\n')).toBe(0);
    expect(totals.leanErrors, r.all(/^lean /).join('\n')).toBe(0);
    expect(totals.objects).toBe(21);
    expect(totals.members).toBeGreaterThan(430);
    expect(r.find(/^sweep greeks/)).toBe('sweep greeks(Greeks): ok=8 lean=0 bridge=0');
  }, 180_000);
  test('indicator sweep workbench: every indicator helper of QCAlgorithm created through the bridge with plausible arguments, ready with a finite value after two days', async () => {
    const r = await runStrategy('IndicatorSweepWorkbench');
    ok(r);
    const end = r.find(/^end helpers=/);
    expect(Number(r.field(end, 'helpers'))).toBeGreaterThan(120);
    expect(r.field(end, 'skipped')).toBe('0');
    expect(r.field(end, 'created')).toBe(String(Number(r.field(end, 'helpers')) - Number(r.field(end, 'failed'))));
    expect(r.field(end, 'finite')).toBe(r.field(end, 'created'));
    expect(Number(r.field(end, 'created')) - Number(r.field(end, 'ready'))).toBeLessThanOrEqual(1); // RDV wants more than two days
    expect(r.find(/^nonFinite /)).toBe('nonFinite ');
    // the only helpers that refuse an equity are the option Greeks and implied volatility (LEAN's rule, in LEAN's words)
    const failed = r.all(/^failed /);
    expect(failed.map((l) => l.replace(/^failed (\S+)\(spy\): .*/, '$1')).sort()).toEqual(['D', 'G', 'IV', 'R', 'T', 'V', 'Γ', 'Δ', 'Θ', 'ρ'].sort());
    for (const l of failed) expect(l).toMatch(/OptionStyle is only defined for SecurityType\.Option/);
  }, 240_000);
  test('statics sweep workbench: every static property, field and enum member of every global type read through the bridge', async () => {
    const r = await runStrategy('StaticsSweepWorkbench');
    ok(r);
    const end = r.find(/^end types=/);
    expect(Number(r.field(end, 'types'))).toBeGreaterThan(190);
    expect(Number(r.field(end, 'members'))).toBeGreaterThan(1000);
    expect(Number(r.field(end, 'enumMembers'))).toBeGreaterThan(4000);
    expect(r.field(end, 'undefined')).toBe('0');
    expect(r.field(end, 'bridgeErrors'), r.all(/^bridge /).join('\n')).toBe('0');
    expect(r.field(end, 'missingGlobals')).toBe('0');
    // what throws is the platform: the worker thread cannot start in wasm
    expect(r.all(/^lean /).map((l) => l.replace(/: .*/, ''))).toEqual(['lean WorkerThread.Instance']); // the OS figures are patched for wasm (the managed heap, the root folder)
  }, 180_000);
  test('databases workbench: the market hours database iterated entry by entry (struct keys), exchange hours, the symbol properties database, the globals', async () => {
    const r = await runStrategy('DatabasesWorkbench');
    ok(r);
    expect(r.find(/^mhdb /)).toMatch(/^mhdb entries=\d{3} types=Base:1,Cfd:\d+,Crypto:\d+,CryptoFuture:\d+,Equity:2,Forex:\d+,Future:\d+,Index:\d+,IndexOption:\d+,Option:2 holidays=\d+ earlyCloses=\d+ lateOpens=\d+ bad=0 firstKey=usa\/Equity\/\[\*\] keyString=Equity-usa-\[\*\]$/);
    expect(r.find(/^spy /)).toBe('spy tz=America/New_York regular=6.5 openMonday=true openSaturday=false thanksgiving=false earlyClose=2013-11-29T13:00:00.000Z es tz=America/New_York dataTz=UTC alwaysOpen=true');
    expect(r.find(/^spdb /)).toMatch(/^spdb equity lot=1 tick=0\.01 mult=1 desc= \| future lot=1 tick=0\.25 mult=50 quote=USD \| crypto lot=1e-8 tick=0\.01 market=BTC-USD \| forex lot=1 tick=0\.00001 pip=0\.0001 \| coinbasePairs=\d+ ethbtc=ETH\/BTC$/);
    expect(r.find(/^globals /)).toBe('globals dataFolder=true version=2.5.0.0 cache=true');
  }, 180_000);
  test('constructor sweep workbench: every global type of the indicator, data, order, security, framework and scheduling namespaces constructed with arguments derived from the manifest', async () => {
    const r = await runStrategy('ConstructorSweepWorkbench');
    ok(r);
    const end = r.find(/^end candidates=/);
    expect(Number(r.field(end, 'candidates'))).toBeGreaterThan(700);
    expect(Number(r.field(end, 'created'))).toBeGreaterThan(540);
    expect(r.field(end, 'bridgeErrors'), r.all(/^bridge /).join('\n')).toBe('0');
    expect(r.field(end, 'noGlobal')).toBe('0');
    // what refuses the sweep's arguments is LEAN's own rule: Greeks of an equity, an ARIMA period, exchanges of a made-up market, an empty order event's text
    const lean = r.all(/^lean /).map((l) => l.replace(/^lean (\S+)\(.*/, '$1'));
    expect(lean.sort()).toEqual(['AutoRegressiveIntegratedMovingAverage', 'CryptoExchange', 'CryptoFutureExchange', 'Delta', 'Gamma', 'GreeksIndicators', 'ImpliedVolatility', 'IntrinioEconomicData', 'OrderEvent', 'Rho', 'Theta', 'Vega'].sort());
  }, 180_000);
  test('method sweep workbench: every query method of QCAlgorithm called once per overload with manifest-derived arguments', async () => {
    const r = await runStrategy('MethodSweepWorkbench');
    ok(r);
    const end = r.find(/^end calls=/);
    expect(Number(r.field(end, 'calls'))).toBeGreaterThan(30);
    expect(r.field(end, 'bridgeErrors'), r.all(/^bridge /).join('\n')).toBe('0');
    // the futures chain methods refuse an equity symbol, in LEAN's words; everything else answers
    expect(r.all(/^lean /).map((l) => l.replace(/^lean (\S+?)\(.*/, '$1')).sort()).toEqual(['FutureChain', 'FutureChains', 'FuturesChain', 'FuturesChains']);
    expect(Number(r.field(end, 'ok'))).toBe(Number(r.field(end, 'calls')) - 4);
  }, 180_000);
  test('api sweep over JavaScript subclasses: a TypeScript indicator, a consolidator from scratch and a custom data point read as their managed base types', async () => {
    const r = await runStrategy('ApiSweepSubclassWorkbench');
    ok(r);
    expect(r.find(/^state /)).toBe('state average=true:144.8924:390 consolidator=6:TradeBar pulse=3:3');
    const totals = JSON.parse(r.find(/^end /).slice(4));
    expect(totals.bridgeErrors, r.all(/^bridge /).join('\n')).toBe(0);
    expect(totals.objects).toBe(7);
    expect(totals.members).toBeGreaterThan(55);
    expect(r.all(/^lean /).map((l) => l.replace(/: .*/, ''))).toEqual(['lean jsDataSymbol.canonical']); // a base data symbol has no canonical
    expect(r.find(/^sweep jsIndicator\(/)).toBe('sweep jsIndicator(Indicator): ok=7 lean=0 bridge=0');
    expect(r.find(/^sweep jsConsolidator\(/)).toBe('sweep jsConsolidator(JsConsolidator): ok=7 lean=0 bridge=0');
  }, 180_000);
  test('setter sweep workbench: every writable primitive property of the settings, universe settings, a security, a bar, a point and an insight written and read back', async () => {
    const r = await runStrategy('SetterSweepWorkbench');
    ok(r);
    expect(r.all(/^bridge /)).toEqual([]);
    expect(r.all(/^lean /)).toEqual([]);
    expect(r.find(/^sweep settings:/)).toBe('sweep settings: written=20 roundTrips=20'); // including performanceSamplePeriod, which turns LEAN's performance tracking on
    expect(r.find(/^sweep universeSettings:/)).toBe('sweep universeSettings: written=9 roundTrips=9');
    expect(r.find(/^end /)).toBe('end {"written":46,"roundTrips":46,"mismatches":0}');
  }, 180_000);
  test('object method sweep workbench: every query method of the portfolio, securities, transactions, a security, a holding, the slice, a ticket, the hours, the cash book and the rules called with manifest-derived arguments', async () => {
    const r = await runStrategy('ObjectMethodSweepWorkbench');
    ok(r);
    expect(r.all(/^bridge /)).toEqual([]);
    expect(r.all(/^lean /)).toEqual([]);
    const totals = JSON.parse(r.find(/^end /).slice(4));
    expect(totals.members).toBeGreaterThan(80);
    expect(totals.ok).toBe(totals.members);
    expect(r.find(/^sweep hours\(/)).toBe('sweep hours(SecurityExchangeHours) methods: ok=13 lean=0 bridge=0 skipped=0');
    expect(r.find(/^sweep dateRules\(/)).toMatch(/^sweep dateRules\(DateRules\) methods: ok=2\d lean=0 bridge=0 skipped=\d$/);
  }, 180_000);
  test('selector sweep workbench: every indicator helper with its optional selector function supplied, every event of held objects subscribed and unsubscribed', async () => {
    const r = await runStrategy('SelectorSweepWorkbench');
    ok(r);
    expect(r.all(/^(bridge|lean) /)).toEqual([]);
    const end = r.find(/^end /);
    expect(Number(r.field(end, 'created'))).toBeGreaterThan(110);
    expect(r.field(end, 'failed')).toBe('0');
    expect(Number(r.field(end, 'ready'))).toBe(Number(r.field(end, 'created')) - 1);
    expect(r.find(/^notReady /)).toBe('notReady RDV'); // relative daily volume wants ten complete days
    expect(r.field(end, 'finite')).toBe(r.field(end, 'created'));
    expect(Number(r.field(end, 'selectorCalls'))).toBeGreaterThan(90000); // every selector ran on every bar of two days
    expect(r.find(/^kinds /)).toMatch(/^kinds IBaseDataBar=\d+ TradeBar=\d+ decimal=\d+ IBaseData=1$/);
    expect(r.find(/^events /)).toBe('events algorithm.insightsGenerated:ok algorithm.nameUpdated:ok algorithm.tagsUpdated:ok securities.collectionChanged:ok indicator.updated:ok consolidator.dataConsolidated:ok universeManager.collectionChanged:ok');
    expect(r.find(/^skipped /)).toBe('skipped D G IV R T Γ Δ Θ ρ'); // the option Greeks helpers have no selector of a kind we write
  }, 180_000);
  test('order overload sweep workbench: every order helper through integer, fractional and negative quantities, a ticker, a security, flags and tags', async () => {
    const r = await runStrategy('OrderOverloadSweepWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const rows = r.all(/^row /);
    expect(rows.length).toBe(38);
    // a fractional quantity is rounded to the lot size by LEAN, a negative one sells, every helper keeps its tag
    for (const helper of ['marketOrder', 'order', 'orderTyped', 'limitOrder', 'stopMarketOrder', 'stopLimitOrder', 'limitIfTouchedOrder', 'trailingStopOrder', 'trailingStopOrderWithStop', 'marketOnCloseOrder']) {
      const [i, f, n] = ['int', 'fraction', 'negative'].map((q) => rows.find((l) => l.startsWith(`row ${helper} ${q}:`)));
      expect(i.replace(' int', ''), helper).toBe(f.replace(' fraction', '').replace('-fraction', '-int'));
      expect(n, helper).toContain('qty=-10 ');
    }
    expect(rows.filter((l) => / Market qty=10 status=Filled/.test(l)).length).toBe(10); // market orders fill on the next bar
    expect(r.find(/^row buy fraction:/)).toBe('row buy fraction: Market qty=10 status=Filled tag=');
    expect(r.find(/^row marketOrder ticker:/)).toBe('row marketOrder ticker: Market qty=10 status=Filled tag=ticker');
    expect(r.find(/^row marketOrder security:/)).toBe('row marketOrder security: Market qty=10 status=Filled tag=security');
    expect(r.find(/^row setHoldings:/)).toMatch(/^row setHoldings: Market qty=\d{3} status=Filled tag=holdings$/);
    expect(r.find(/^row order negative fraction:/)).toBe('row order negative fraction: Market qty=-0.4 status=Invalid tag='); // below the lot size
    expect(r.find(/^row marketOrder zero:/)).toBe('row marketOrder zero: Market qty=0 status=Invalid tag=');
    expect(r.find(/^end /)).toMatch(/^end tickets=38 failed=0 holdings=\d+ Filled=18 Submitted=18 Invalid=2$/);
  }, 180_000);
  test('model sweep workbench: every fee, fill, slippage, buying power, settlement, price variation, margin interest and data filter model constructed, assigned to the security and exercised by a fill', async () => {
    const r = await runStrategy('ModelSweepWorkbench');
    ok(r);
    expect(r.find(/^queue /)).toBe('queue 74 models over 8 slots');
    expect(r.all(/^bridge /)).toEqual([]);
    const refused = r.all(/^lean /).map((l) => l.replace(/: .*/, '').replace('lean ', ''));
    // models made for another asset class refuse an equity in LEAN's words: crypto and Indian fee models, the futures options margin, the crypto future interest rates
    expect(refused).toEqual(['feeModel=BinanceCoinFuturesFeeModel', 'feeModel=BinanceFeeModel', 'feeModel=BinanceFuturesFeeModel', 'feeModel=BitfinexFeeModel', 'feeModel=BybitFeeModel', 'feeModel=BybitFuturesFeeModel', 'feeModel=KrakenFeeModel', 'feeModel=SamcoFeeModel', 'feeModel=ZerodhaFeeModel', 'buyingPowerModel=FuturesOptionsMarginModel', 'marginInterestRateModel=BinanceFutureMarginInterestRateModel', 'marginInterestRateModel=BybitFutureMarginInterestRateModel', 'marginInterestRateModel=dYdXFutureMarginInterestRateModel']);
    expect(r.find(/^skipped /)).toBe('skipped slippageModel=MarketImpactSlippageModel'); // its constructor wants an algorithm
    const rows = r.all(/^row /);
    expect(rows.length).toBe(60);
    for (const row of rows) expect(row, row).toMatch(/^row (\w+)=(\w+): readBack=\2 order=/); // what was assigned is what reads back
    expect(rows.filter((l) => / order=Filled /.test(l)).length).toBe(56);
    expect(r.find(/^row buyingPowerModel=CashBuyingPowerModel:/)).toContain('order=Invalid'); // a cash account refuses the margin the earlier fills used up
    // the crypto future and option margin models cast the security and fail inside LEAN's margin check: the order stays new and the algorithm gets an error
    expect(rows.filter((l) => / order=New /.test(l)).map((l) => l.replace(/^row buyingPowerModel=(\w+):.*/, '$1'))).toEqual(['BinanceCryptoFutureMarginModel', 'CryptoFutureMarginModel', 'OptionMarginModel']);
    expect(r.errors.filter((l) => /Error executing margin models: Specified cast is not valid/.test(l)).length).toBe(3);
    expect(r.find(/^row feeModel=InteractiveBrokersFeeModel:/)).toBe('row feeModel=InteractiveBrokersFeeModel: readBack=InteractiveBrokersFeeModel order=Filled fee=1');
    expect(r.find(/^row feeModel=FeeModel:/)).toBe('row feeModel=FeeModel: readBack=FeeModel order=Filled fee=0');
    expect(r.find(/^end /)).toBe('end rows=60 failed=13 skipped=1 left=0 readBackMismatch=0 filled=56 invalid=1 holdings=56');
  }, 180_000);
  test('brokerage model sweep workbench: every brokerage model constructed, asked every query of the interface for the equity and installed', async () => {
    const r = await runStrategy('BrokerageModelSweepWorkbench');
    ok(r);
    expect(r.all(/^bridge /)).toEqual([]);
    expect(r.all(/^skipped /)).toEqual([]);
    const rows = r.all(/^row /);
    expect(rows.length).toBe(39);
    for (const row of rows) expect(row, row).toMatch(/ fill=EquityFillModel .* benchmark=(Security|Func)Benchmark .* defaultMarkets=\d+/);
    expect(r.find(/^row InteractiveBrokersBrokerageModel /)).toContain('fee=InteractiveBrokersFeeModel fill=EquityFillModel slippage=NullSlippageModel buyingPower=SecurityMarginModel settlement=ImmediateSettlementModel interest=NullMarginInterestRateModel shortable=NullShortableProvider leverage=2 requiredFree=0 benchmark=FuncBenchmark submit=true submitLimit=true execute=true update=true');
    expect(r.find(/^row InteractiveBrokersBrokerageModel /)).toContain('install=true installedFee=InteractiveBrokersFeeModel:true');
    // cash-only brokerages take a cash account; the crypto brokerages refuse an equity order in LEAN's words
    for (const cash of ['BinanceUSBrokerageModel', 'CoinbaseBrokerageModel', 'GDAXBrokerageModel']) expect(r.find(new RegExp(`^row ${cash} `)), cash).toContain('account=Cash');
    expect(rows.filter((l) => / submit=false:NotSupported/.test(l)).length).toBe(16);
    // LEAN's refusals: Bitfinex and Bybit models made for crypto, and the Coinbase install, where LEAN restores the equity's saved leverage of two on the cash model
    expect(r.all(/^lean /).map((l) => l.replace(/: .*/, '').replace('lean ', ''))).toEqual(['BitfinexBrokerageModel.buyingPower', 'BitfinexBrokerageModel.leverage', 'BitfinexBrokerageModel.install', 'BybitBrokerageModel.fee', 'BybitBrokerageModel.install', 'CoinbaseBrokerageModel.install']);
    expect(r.find(/^lean CoinbaseBrokerageModel.install/)).toContain('CashBuyingPowerModel does not allow setting leverage');
    expect(r.find(/^end /)).toBe('end models=39 failed=6 skipped=0 bridge=0 installedMismatch=0 submitRefused=16');
  }, 180_000);
  test('framework model sweep workbench: every LEAN alpha and risk model at once, each portfolio construction and execution model in turn', async () => {
    const base = await runStrategy('FrameworkModelSweepWorkbench');
    ok(base);
    expect(base.find(/^models /)).toBe('models alpha=CompositeAlphaModel construction=EqualWeightingPortfolioConstructionModel execution=ImmediateExecutionModel risk=CompositeRiskManagementModel universe=ManualUniverseSelectionModel');
    const end = base.find(/^end /);
    expect(end).toMatch(/^end generated=1948 insights=\d+ filled=666 invested=true securities=2 spy=3134 ibm=3320$/);
    expect(Number(base.field(end, 'insights'))).toBeGreaterThan(1948); // seven alphas over five days, the constant one every bar
    const expectations = {
      'construction=AccumulativeInsight': /filled=3424 invested=true .* spy=600 ibm=1271$/,
      'construction=RiskParity': /filled=10 invested=true .* spy=4129 ibm=2939$/,
      'construction=MeanReversion': /filled=1102 invested=true .* spy=0 ibm=6508$/,
      'construction=InsightWeighting': /filled=0 invested=false/, // LEAN's alphas emit no weights
      'execution=StandardDeviation': /filled=5 invested=true .* spy=410 ibm=-292$/,
      'execution=Vwap': /filled=523 invested=true .* spy=-3331 ibm=-3510$/,
      'execution=Spread': /filled=665 invested=true .* spy=3134 ibm=3320$/,
    };
    for (const [parameter, pattern] of Object.entries(expectations)) {
      const [key, value] = parameter.split('=');
      const r = await runStrategy('FrameworkModelSweepWorkbench', { [key]: value });
      ok(r);
      expect(r.find(/^end /), parameter).toMatch(pattern);
    }
    // LEAN's own refusals, in its words
    const meanVariance = await runStrategy('FrameworkModelSweepWorkbench', { construction: 'MeanVariance' });
    expect(meanVariance.runtimeError?.Message ?? '').toContain("MeanVarianceOptimizationPortfolioConstructionModel does not accept 'null' as Insight.Magnitude");
    const sector = await runStrategy('FrameworkModelSweepWorkbench', { sector: 'yes' });
    expect(sector.runtimeError?.Message ?? '').toContain('MaximumSectorExposureRiskManagementModel.OnSecuritiesChanged: Please select a portfolio selection model that selects securities with fundamental data');
  }, 600_000);
  test('consolidator sweep workbench: every consolidator type attached to the minute subscription and emitting, the three volatility models', async () => {
    const r = await runStrategy('ConsolidatorSweepWorkbench');
    ok(r);
    expect(r.find(/^end /)).toBe('end attached=18 emitting=17 refused=4 failed=1 calendarCalls=2');
    const rows = Object.fromEntries(r.all(/^row /).map((l) => [l.slice(4, l.indexOf(':')), l.slice(l.indexOf(': ') + 2)]));
    // two days of minute bars: 52 quarter hours, 26 blocks of thirty, 780 bars one by one, 14 market hours
    expect(rows['TradeBarConsolidator']).toBe('emitted=52 consolidated=TradeBar working=none input=TradeBar output=TradeBar');
    expect(rows['BaseDataConsolidator']).toBe('emitted=52 consolidated=TradeBar working=none input=BaseData output=TradeBar');
    expect(rows['QuoteBarConsolidator']).toBe('emitted=52 consolidated=QuoteBar working=none input=QuoteBar output=QuoteBar'); // the equity subscription carries quotes too
    expect(rows['TradeBarConsolidator(count)']).toBe('emitted=26 consolidated=TradeBar working=none input=TradeBar output=TradeBar');
    expect(rows['TradeBarConsolidator(count,span)']).toBe('emitted=780 consolidated=TradeBar working=none input=TradeBar output=TradeBar');
    expect(rows['MarketHourAwareConsolidator']).toBe('emitted=14 consolidated=TradeBar working=none input=TradeBar output=TradeBar');
    expect(rows['SequentialConsolidator']).toBe('emitted=52 consolidated=TradeBar working=none input=TradeBar output=TradeBar');
    expect(rows['TradeBarConsolidator(calendar)']).toBe('emitted=0 consolidated=none working=TradeBar input=TradeBar output=TradeBar'); // a week-long calendar from a JS function
    for (const renko of ['RenkoConsolidator', 'WickedRenkoConsolidator', 'ClassicRenkoConsolidator', 'RangeConsolidator', 'ClassicRangeConsolidator', 'VolumeRenkoConsolidator', 'DollarVolumeRenkoConsolidator']) expect(rows[renko], renko).toMatch(/^emitted=[1-9]\d* consolidated=(Renko|Range|VolumeRenko)Bar working=\1Bar /);
    // LEAN refuses an input type the subscription does not carry, and the classic renko with a non-classic type, in its words
    expect(r.all(/^refused /).map((l) => l.replace(/^refused (\w+): .*input type: (\w+).*/, '$1=$2'))).toEqual(['DynamicDataConsolidator=DynamicData', 'OpenInterestConsolidator=Tick', 'TickConsolidator=Tick', 'TickQuoteBarConsolidator=Tick']);
    expect(r.all(/^failed /)).toEqual(['failed ClassicRenkoConsolidator(type): Please use the new RenkoConsolidator type if RenkoType is not Classic']);
    expect(r.find(/^volatility /)).toBe('volatility spy=StandardDeviationOfReturnsVolatilityModel:true ibm=RelativeStandardDeviationVolatilityModel:true indicator=true:780 base=0 requirements=0');
  }, 180_000);
  test('universe model sweep workbench: LEAN universe selection models side by side on the coarse fundamental window', async () => {
    const r = await runStrategy('UniverseModelSweepWorkbench');
    ok(r);
    expect(r.find(/^end /)).toBe('end universes=13 securities=57 active=57 addedDistinct=58 removed=2');
    const members = r.all(/^member /).map((l) => l.slice(7));
    // the fundamental universes carry a GUID in their name; their types and sizes are what matters
    const fundamental = members.filter((m) => m.startsWith('fundamental-')).map((m) => m.replace(/^fundamental-\d+:/, '')).sort();
    expect(fundamental).toEqual(['CoarseFundamentalUniverse=0', 'CoarseFundamentalUniverse=2', 'FineFundamentalFilteredUniverse=0', 'FineFundamentalFilteredUniverse=0', 'FundamentalUniverseFactory=2']); // the EMA cross and the coarse top two; QC500 and the fine model find no fine data in the sample
    expect(members.filter((m) => !m.startsWith('fundamental-')).map((m) => m.replace(/--?\d+=/, '='))).toEqual(['composite-custom-equity-usa=1', 'custom-equity-usa=1', 'everyday_midnight=1', 'inception-equity-usa=2', 'manual-universe-selection-model-equity-usa=1', 'qc-energy-etf-basket-equity-usa=19', 'qc-metals-etf-basket-equity-usa=13', 'qc-technology-etf-basket-equity-usa=16']);
    expect(r.find(/^calls /)).toBe('calls coarse=4 compositeCustom=5 custom=5 fine=4 fineCoarse=4 fineRows0=4 fundamental=4 scheduled=4'); // every JS selector called once per day, the fine one with nothing to filter
    expect(r.find(/^added /)).toBe('added SPY=1 AAPL=0 IBM=1 BAC=1 AIG=2 GOOG=1 NFLX=1 FAKE=0 XLE=1 XLK=1 GLD=1'); // the inception dates admit SPY and BAC and not the 2015 ticker, the custom model toggles AIG by day parity
  }, 180_000);
  test('tick workbench: trade and quote ticks with their fields, tick consolidators, an indicator on ticks, a fill from ticks, tick history and the cache', async () => {
    const r = await runStrategy('TickWorkbench');
    ok(r);
    expect(r.find(/^first trade /)).toBe('first trade time=2013-10-07T09:30:00.007Z price=144.747139106 last=144.747139106 quantity=578 exchange=NASDAQ code=Q sale=2000 parsed=8192');
    expect(r.find(/^first quote /)).toBe('first quote time=2013-10-07T09:30:00.007Z bid=144.747139106x1966 ask=0x0 price=144.747139106'); // a bid-only quote tick, as in the file
    expect(r.find(/^until ten: /)).toBe('until ten: slices=75154 trades=38131 quotes=355594');
    // the bar-typed history refuses tick resolution in LEAN's words; the slice form and the typed form return every tick of the minute
    expect(r.find(/^history /)).toBe('history slices=2167 ticks=12148 trades=806 quotes=11342 typed=12148 spanOk=true refused=Calling History<TradeBar> method with Resolution.Tick will r');
    expect(r.find(/^cache /)).toBe('cache hasTick=true hasTradeBar=false ticks=3 price=true bid=true ask=true lastType=Tick');
    expect(r.find(/^exchanges /)).toBe('exchanges 12 top ARCA=9245 NASDAQ=8433 BATS=7323');
    expect(r.find(/^order /)).toBe('order status=Filled fill=145.015173352 events=2');
    // quit at eleven: three half-hour bars from the tick consolidators, the indicator fed through one of them
    expect(r.find(/^end /)).toBe('end slices=189103 trades=38131 quotes=355594 counted=658781 suspicious=0 tradeBars=3 quoteBars=3 smaReady=true smaSamples=3 holdings=10');
  }, 300_000);
  test('python spellings workbench: every override spelled the Python way on every kind of JS class the engine calls, including a property', async () => {
    const r = await runStrategy('PythonSpellingsWorkbench');
    ok(r);
    const calls = Object.fromEntries(r.all(/^call /).map((l) => l.slice(5).split('=')).map(([k, v]) => [k, Number(v)]));
    expect(calls).toEqual({
      'algorithm.on_data': 782, 'algorithm.on_end_of_algorithm': 1, 'algorithm.on_order_event': 100,
      'alpha.on_securities_changed': 2, 'alpha.update': 782,
      'brokerage.can_submit_order': 51, 'brokerage.get_fee_model': 3,
      'consolidator.on_data_consolidated': 26, 'consolidator.scan': 1414, 'consolidator.update': 780, // the wrapper calls the sealed base once per bar
      'data.default_resolution': 1, 'data.get_source': 3, 'data.reader': 3,
      'duckFee.get_order_fee': 466, 'fee.get_order_fee': 465, // the duck on SPY, the subclass through the brokerage model on the others
      'execution.execute': 782, 'execution.on_securities_changed': 2,
      'handler.handle_message': 1,
      'indicator.compute_next_value': 780,
      'initializer.initialize': 3,
      'risk.manage_risk': 782,
      'universe.create_universes': 1,
    });
    // the Python-spelled property answers both the engine (is_ready read as IsReady) and JS reading isReady on the instance
    expect(r.find(/^state /)).toBe('state average=true:true:143.14 consolidated=26 points=2 filled=49 ibmFee=SnakeFee spyFee=DuckFee ticket=Filled invested=false fees=92.5');
    expect(r.find(/^handler /)).toBe('handler SnakeHandler sameObject=true');
  }, 180_000);
  test('python port workbench: a strategy kept in Python spelling throughout (snake_case members, UPPER_SNAKE enum members, Python hooks)', async () => {
    const r = await runStrategy('PythonPortWorkbench');
    ok(r);
    expect(r.find(/^check enums /)).toBe('check enums true true true true true false'); // every Python enum member equals its camelCase twin and is not enumerated
    expect(r.find(/^check settings /)).toBe('check settings 0.05 true tif=GoodTilCanceledTimeInForce same=true'); // the snake_case set reached the managed setter
    expect(r.find(/^check start /)).toBe('check start 2013-10-07 2013-10-07 brokerage=InteractiveBrokersBrokerageModel warming=true');
    expect(r.find(/^check warmup /)).toBe('check warmup finished at 2013-10-07T00:00:00.000Z fast_ready=true');
    expect(r.find(/^check ordered /)).toBe('check ordered at 2013-10-07T10:08:00.000Z open=0 is_open=true');
    expect(r.find(/^check liquidated /)).toBe('check liquidated tickets=1 holdings=0 avg=false');
    expect(r.all(/^check end of day /).length).toBe(6); // two securities, the warm-up day included
    expect(r.find(/^fills /)).toBe('fills SPY:327:buy IBM:10:buy SPY:-327:sell');
    expect(r.find(/^end /)).toBe('end fired=2 invested=true value=true cash=true fees=true history=5 securities=2 ibm=10 total_fees_same=true');
  }, 180_000);
  test('python indexing workbench: bracket indexing of windows, slices, securities and the portfolio reads as the method form', async () => {
    const r = await runStrategy('PythonIndexingWorkbench');
    ok(r);
    for (const idiom of ['window[0]', 'window[4]', 'bars[symbol]', 'bars[ticker]', 'slice[symbol]', 'quote_bars[symbol]', 'securities[ticker]', 'securities[symbol].holdings', 'portfolio[symbol]', 'quotes[0]']) {
      expect(r.find(new RegExp(`^row ${idiom.replace(/[[\]().]/g, '\\$&')}=`)), idiom).toMatch(/=true:/);
    }
    expect(r.find(/^row portfolio\[symbol\]=/)).toBe('row portfolio[symbol]=true:343');
    expect(r.find(/^row missing=/)).toBe('row missing=null typo=null ibmInSlice=true'); // a key the dictionary lacks reads as null, like get(key)
    expect(r.find(/^row beyond=/)).toBe('row beyond=null grown=8 count=5 ready=true'); // LEAN's rolling window grows for an index past its size, as in Python
    expect(r.find(/^row in=/)).toBe('row in=false containsKey=true'); // `in` is not supported, containsKey is
    expect(r.find(/^end /)).toBe('end rows=14 invested=true spy=true');
  }, 180_000);
  test('holidays workbench: the market hours database over Thanksgiving week, date collections as Dates, a dictionary entry destructured', async () => {
    const r = await runStrategy('HolidaysWorkbench');
    ok(r);
    expect(r.find(/^isDateOpen /)).toBe('isDateOpen 27=true 28=false 29=true 30=false');
    expect(r.find(/^nextOpen /)).toBe('nextOpen from 27 16:00 → 11-29T09:30; nextClose from 29 09:30 → 11-29T13:00; nextClose from 26 09:30 → 11-26T16:00');
    expect(r.find(/^isOpen /)).toBe('isOpen 29 12:30=true 29 13:30=false 28 10:00=false 29 13:30 extended=false');
    expect(r.find(/^segments /)).toBe('segments 29: PreMarket:04:00:00-09:30:00 Market:09:30:00-13:00:00');
    expect(r.find(/^holidays /)).toBe('holidays total=293 dates=true in window: 11-28 earlyCloses: 11-29@13:00:00');
    expect(r.find(/^tradeable /)).toBe('tradeable 11-25,11-26,11-27,11-29,12-02,12-03 dates=true eachDay=11-27,11-28,11-29,11-30');
    // the dates of a date rule and the UTC event times of a time rule read as Dates, the order types of a brokerage model as enum numbers
    expect(r.find(/^rule /)).toBe('rule dates=11-25,11-26,11-27,11-29,12-02,12-03 eventTimes=11-27T20:50,11-29T17:50 orderTypes=ComboLegLimit,ComboLimit,ComboMarket,Limit,LimitIfTouched,Market,MarketOnClose,MarketOnOpen,OptionExercise,StopLimit,StopMarket,TrailingStop');
    expect(r.find(/^bars /)).toBe('bars 11-25T16:00 11-26T16:00 11-27T16:00 11-29T13:00 12-02T16:00 12-03T16:00'); // the half day's bar ends at 13:00
    const fired = r.all(/^fired /).map((l) => l.slice(6));
    expect(fired.filter((f) => f.startsWith('close-10'))).toEqual(['close-10 11-25T15:50', 'close-10 11-26T15:50', 'close-10 11-27T15:50', 'close-10 11-29T12:50', 'close-10 12-02T15:50', 'close-10 12-03T15:50']);
    expect(fired.filter((f) => f.startsWith('open'))).toEqual(['open 11-25T09:30', 'open 11-26T09:30', 'open 11-27T09:30', 'open 11-29T09:30', 'open 12-02T09:30', 'open 12-03T09:30']);
    expect(fired.filter((f) => f.startsWith('eod'))).toEqual(['eod 11-25T15:50', 'eod 11-26T15:50', 'eod 11-27T15:50', 'eod 11-29T12:50', 'eod 12-02T15:50', 'eod 12-03T15:50']); // ten minutes before each close, none on the holiday
    expect(fired.filter((f) => f.startsWith('midnight')).length).toBe(9); // every calendar day, the holiday and the weekend included
    expect(r.find(/^end /)).toBe('end bars=6 fired=27');
  }, 180_000);
  test('indicator extensions workbench: every composition helper over a moving average, with constants, indicators, the typed and untyped of, weightedBy and update', async () => {
    const r = await runStrategy('IndicatorExtensionsWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    expect(r.find(/^identities /)).toBe('identities plus=true minus=true minusSelf=0 times=true overConst=true overSelf=1 plusInd=true ofEqualsManual=true'); // the chained rate of change equals one fed by hand from the average's updated event
    const chains = Object.fromEntries(r.all(/^chain /).map((l) => { const m = /^chain (\w+): (.*)$/.exec(l); return [m[1], m[2]]; }));
    expect(Object.keys(chains).sort()).toEqual(['ema', 'max', 'min', 'minusConst', 'minusSelf', 'ofRoc', 'ofTyped', 'overConst', 'overSelf', 'plusConst', 'plusInd', 'sma', 'timesConst', 'timesInd', 'weightedBy']);
    expect(chains.ema).toMatch(/^ready=true samples=771 value=\d+\.\d+ type=ExponentialMovingAverage$/); // the average is ready after 10 bars, so its chains see 771 of 780
    expect(chains.plusConst).toMatch(/^ready=true samples=780 value=\d+\.\d+ type=CompositeIndicator$/); // a composite with a constant updates with every bar
    expect(chains.ofTyped).toMatch(/^ready=true samples=771 value=-?\d+\.\d+ type=Momentum$/);
    expect(chains.weightedBy).toMatch(/^ready=true samples=780 value=\d+\.\d+ type=\w+$/);
    expect(r.find(/^end /)).toMatch(/^end sma=143\.234907 smaSamples=780 manualUpdates=780 manualRoc=-0\.000362 chains=15 allReady=true allFinite=true$/);
  }, 180_000);
  test('setup sweep workbench: every setup overload of the algorithm called once (securities of every type and form, benchmarks, cash, warm-up, statistics, plots, consolidators, training)', async () => {
    const r = await runStrategy('SetupSweepWorkbench');
    ok(r);
    expect(r.all(/^row (lean|bridge) /)).toEqual([]);
    expect(r.find(/^end /)).toBe('end rows=72 ok=72 lean=0 bridge=0 securities=21 consolidated=186 trained=9 tags=setup,sweep,third name=setup sweep');
    // the hour, quarter-hour, half-hour, daily and ten-bar consolidators of one minute day, the immediate and the scheduled training
    expect(r.all(/^row ok /).length).toBe(72);
  }, 180_000);
  test('contingent orders workbench: the bracket helper, factory compositions, cancel propagation to children and siblings, an OCO after a market entry, an update applied on the next step, a stop that cancels its limit sibling', async () => {
    const r = await runStrategy('ContingentOrdersWorkbench');
    ok(r);
    const steps = r.all(/^step /).map((l) => l.slice(5));
    expect(steps).toEqual([
      // a market entry fills at once; its children are triggered (!) and working
      'bracket Market:100:Filled:3:live:OneTriggersOther/Parent Limit:-100:Submitted:3:live:OneCancelsOther+OneTriggersOther/Child! StopMarket:-100:Submitted:3:live:OneCancelsOther+OneTriggersOther/Child!',
      // a limit entry far from the market: the children wait
      'limitBracket Limit:100:Submitted:3:live:OneTriggersOther/Parent Limit:-100:Submitted:3:waiting:OneCancelsOther+OneTriggersOther/Child StopMarket:-100:Submitted:3:waiting:OneCancelsOther+OneTriggersOther/Child',
      'cancelParent true',
      'afterCancelParent Limit:100:Canceled:3:live:OneTriggersOther/Parent Limit:-100:Canceled:3:live:OneCancelsOther+OneTriggersOther/Child StopMarket:-100:Canceled:3:live:OneCancelsOther+OneTriggersOther/Child',
      // a take profit that triggers a market order of its own, in an OCO with the stop, under a limit entry: four orders in one contingency
      'chain Limit:100:Submitted:4:live:OneTriggersOther/Parent Limit:-100:Submitted:4:waiting:OneCancelsOther+OneTriggersOther/Child+OneTriggersOther/Parent Market:10:Submitted:4:waiting:OneTriggersOther/Child StopMarket:-100:Submitted:4:waiting:OneCancelsOther+OneTriggersOther/Child',
      'cancelSibling true',
      // canceling the held take profit cancels what it would trigger and its OCO sibling; the entry keeps working
      'afterCancelSibling Limit:100:Submitted:4:live:OneTriggersOther/Parent Limit:-100:Canceled:4:live:OneCancelsOther+OneTriggersOther/Child+OneTriggersOther/Parent Market:10:Canceled:4:live:OneTriggersOther/Child StopMarket:-100:Canceled:4:live:OneCancelsOther+OneTriggersOther/Child',
      'afterCancelAll Limit:100:Canceled:4:live:OneTriggersOther/Parent Limit:-100:Canceled:4:live:OneCancelsOther+OneTriggersOther/Child+OneTriggersOther/Parent Market:10:Canceled:4:live:OneTriggersOther/Child StopMarket:-100:Canceled:4:live:OneCancelsOther+OneTriggersOther/Child',
      'oco Limit:-200:Submitted:2:live:OneCancelsOther StopMarket:-200:Submitted:2:live:OneCancelsOther',
      // an update is accepted at once and applied by the transaction handler on the next step, as in LEAN's own regression
      'updateOco true applied=false tag= updates=1 sibling=Submitted',
      'updateOcoNext applied=true tag=moved status=UpdateSubmitted',
      // the stop pulled to the market fills with the next bar and cancels its limit sibling
      'afterStopHit Limit:-200:Canceled:2:live:OneCancelsOther StopMarket:-200:Filled:2:live:OneCancelsOther',
      'open 2 invested=false holdings=0',
    ]);
    expect(r.all(/^event /).map((l) => l.replace(/^event \d+ /, ''))).toEqual([
      'Filled Market 100', 'Canceled Limit 0', 'Canceled Limit 0 Contingent parent order N was canceled', 'Canceled StopMarket 0 Contingent parent order N was canceled',
      'Canceled Limit 0', 'Canceled Market 0 Contingent parent order N was canceled', 'Canceled StopMarket 0 Contingent sibling order N was canceled', 'Canceled Limit 0',
      'Filled Market 100', 'Filled StopMarket -200', 'Canceled Limit 0 Contingent sibling order N was filled', 'Canceled Limit 0', 'Canceled StopMarket 0 Contingent sibling order N was canceled',
    ]);
    expect(r.find(/^end /)).toBe('end steps=10 orders=13 filled=3 canceled=10 contingent=12 holdings=0');
  }, 180_000);
  test('greek spellings workbench: the option Greek helpers as letters (d, g, t, r, v, iv) and as Greek letters (Δ/δ, Γ/γ, Θ/θ, ρ, IV), null and undefined for a skipped argument', async () => {
    const r = await runStrategy('GreekSpellingsWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    expect(r.find(/^contract /)).toMatch(/^contract GOOG {2}151231C00750000 strike=750 underlying=749\.11 expiry=2015-12-31 bid=6\.3 ask=7\.3 last=0$/);
    const greeks = Object.fromEntries(r.all(/^greek /).map((l) => { const m = /^greek (\S+): type=(\w+) ready=(\w+) value=(\S+)$/.exec(l); return [m[1], { type: m[2], ready: m[3], value: Number(m[4])}]; }));
    expect(Object.keys(greeks).length).toBe(22);
    for (const [name, g] of Object.entries(greeks)) {
      expect(g.ready, name).toBe('true');
      expect(Number.isFinite(g.value), name).toBe(true);
      expect(g.type, name).toBe({ d: 'Delta', g: 'Gamma', t: 'Theta', r: 'Rho', v: 'Vega', i: 'ImpliedVolatility', I: 'ImpliedVolatility', δ: 'Delta', Δ: 'Delta', γ: 'Gamma', Γ: 'Gamma', θ: 'Theta', Θ: 'Theta', ρ: 'Rho' }[name[0]]);
    }
    // the upper- and lower-case Greek letters reach the same C# method; the letter helpers default to the model of the option style
    // (binomial for an American contract) while LEAN's Greek-letter helpers default to Black-Scholes, as in LEAN's own signatures
    expect(r.find(/^end /)).toBe('end created=22 failed=0 allReady=true allFinite=true d=true g=true t=true iv=true letterDefaultsToStyleModel=true nullIsUndefined=true');
    expect(greeks.δ.value).toBeCloseTo(0.4633, 4);
    expect(greeks.d.value).toBeCloseTo(0.4594, 4);
    expect(greeks.iv.value).toBeCloseTo(0.1367, 4);
  }, 180_000);
  test('candlestick sweep workbench: every pattern of candlestickPatterns created through the bridge, with a penetration factor and a selector where they apply, ready with a valid signal after two days', async () => {
    const r = await runStrategy('CandlestickSweepWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    expect(r.find(/^notReady /)).toBe('notReady ');
    expect(r.find(/^invalid /)).toBe('invalid ');
    expect(r.find(/^end /)).toBe('end patterns=61 created=69 failed=0 ready=69 valid=69 firing=37 samples=780 warmed=ready=true samples=11'); // 8 patterns take a penetration factor, the doji also a selector
    const firing = r.find(/^firing /).slice(7).split(' ');
    expect(firing.length).toBe(37);
    expect(firing).toEqual(expect.arrayContaining(['Doji:86', 'Doji*:86', 'Engulfing:27', 'Hikkake:53', 'LongLineCandle:156', 'DarkCloudCover:1', 'DarkCloudCover*:1'])); // the selector form of the doji agrees with the plain one
  }, 180_000);
  test('accounting workbench: every holding, portfolio, cash book and cash property, the transaction queries and the identities between them over a daily trade sequence with a cash dividend', async () => {
    const r = await runStrategy('AccountingWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]); // every identity held on every step: values, costs, unrealized and realized profits, fees, sales, margin, the free buffer
    expect(r.find(/^holding SPY /)).toBe('holding SPY qty=100 avg=179.37 price=178.54 invested=true long=true short=false leverage=1 target=null lastTradeProfit=0 totalDividends=0 totalFees=1 totalSaleVolume=17937 type=Equity');
    // a working limit of 10 on a holding of 50: the remaining quantity, the projected holding, the tickets by symbol and by brokerage id
    expect(r.find(/^openOrders /)).toBe('openOrders open=1 openSpyTickets=1 remaining=10 projected=50/10/60 spyTickets=4 byBrokerageId=1 lastOrderId=5 ordersCount=5 minimumOrderSize=0');
    expect(r.find(/^cash /)).toBe('cash usd=91285.43 symbol=USD currencySymbol=$ rate=1 valueInAccount=91285.43 securitySymbols=0 total=91285.43 keys=USD convert=10/10 unsettled=0 unsettledKeys=USD');
    expect(r.find(/^ibm closed /)).toBe('ibm closed qty=0 invested=false profit=-108.07 netProfit=-110.07 fees=2 lastTradeProfit=-108.07 saleVolume=13428.98 unrealized=0 holdingsValue=0 avg=0');
    // SPY's December 2013 dividend (0.99 a share, raw prices) paid on the 50 shares held at the ex-date
    expect(r.find(/^spy after dividend /)).toBe('spy after dividend qty=50 totalDividends=49.5 dividends=SPY:0.99@181.5');
    expect(r.find(/^end /)).toBe('end steps=9 failures=0 invested=false cash=100412.93 tpv=100412.93 profit=418.93 netProfit=412.93 fees=6 sales=85568.48 orders=7 spyDividends=49.5 count=2 keys=IBM,SPY');
  }, 180_000);
  test('properties sweep workbench: every property of QCAlgorithm read through the bridge at initialize, the first bar and the end; the calendar, statistics, queues and clocks used as a user would', async () => {
    const r = await runStrategy('PropertiesSweepWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    expect(r.find(/^end /)).toBe('end props=64 failed=0 nulls=2'); // PandasConverter (no Python) and RunTimeError (none) are the nulls
    const props = Object.fromEntries(r.all(/^prop /).map((l) => { const [, name, ...rest] = l.split(' '); return [name, rest.join(' ')]; }));
    expect(props.Benchmark).toBe('init:null bar:SecurityBenchmark end:SecurityBenchmark'); // set by LEAN after initialize
    expect(props.CurrentSlice).toBe('init:null bar:Slice(count=1) end:Slice(count=1)');
    expect(props.IsWarmingUp).toBe('init:boolean:true');
    expect(props.Portfolio).toBe('init:SecurityPortfolioManager(count=1)');
    expect(props.DebugMessages).toMatch(/^init:ConcurrentQueue`1\(count=0\)/);
    expect(props.UtcTime).toBe('init:Date:2013-10-07T04:00:00.000Z');
    expect(props.TimeZone).toBe('init:CachedDateTimeZone');
    expect(r.find(/^usage /)).toMatch(/^usage tradingDays=5\/5 thanksgivingWeekBusinessDays=4 runtimeStatistics=custom statsSummary=true statsTrades=0 debugQueue=true logQueue=0 utcNowStatic=true timeKeeper=2013-10-08T20:00:00\.000Z zone=America\/New_York algorithmId=PropertiesSweepWorkbench status=Running mode=Backtesting target=LocalPlatform flags=false\/false\/USD counts=tags=0 insights=0 active=1 securities=1 universes=1 benchmark=143\.07840976\d currentSlice=2013-10-08T16:00:00\.000Z settings=0\.0025\/true subscriptions=2$/);
  }, 180_000);
  test('end error workbench: the lines printed before a failure in onEndOfAlgorithm or in the last bar reach the packets and the log file', async () => {
    for (const where of ['end', 'data']) {
      const r = await runStrategy('EndErrorWorkbench', { where });
      expect(r.summary.status).toBe('RuntimeError');
      expect(r.runtimeError?.Message).toMatch(where === 'end' ? /failure in onEndOfAlgorithm/ : /failure in onData at the last bar/);
      const printed = where === 'end' ? ['summary bars=390', 'log line before the failure', 'error line before the failure'] : ['last bar reached', 'log before the failure in onData'];
      // packets (what the console shows) and the log file (what LEAN saves on exit; its upstream Exit copied the log store
      // before draining the queues, so these lines were lost from the file)
      for (const line of printed) {
        expect(r.debug.concat(r.packets.filter((p) => p.type === 'Log' || p.type === 'HandledError').map((p) => String(p.packet?.Message ?? '').replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} /, ''))), `packet: ${line}`).toContain(line);
        expect(r.lines.some((l) => l.endsWith(line)), `log file: ${line}`).toBe(true);
      }
      expect(r.lines.some((l) => /Runtime Error: Error: failure in/.test(l))).toBe(true);
    }
  }, 180_000);
  test('slice api workbench: get by symbol, by type and with a default, the dictionaries and their iteration, tryGetValue, containsKey by ticker, and a slice built in JavaScript merged in', async () => {
    const r = await runStrategy('SliceApiWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^slice /).map((l) => [/^slice (\w+)=/.exec(l)[1], l.slice(6)]));
    expect(lines.count).toBe('count=2 hasData=true keys=IBM,SPY values=2 allData=4'); // allData holds the trade and the quote bar of each symbol
    expect(lines.time).toBe('time=2013-10-07T09:31:00.000Z utc=2013-10-07T13:31:00.000Z');
    expect(lines.getSymbol).toBe('getSymbol=144.77 TradeBar');
    expect(lines.getDefault).toBe('getDefault=null true');
    expect(lines.getType).toBe('getType=TradeBars count=2 spy=144.77 keys=IBM,SPY');
    expect(lines.getTypeSymbol).toBe('getTypeSymbol=135.97');
    expect(lines.getQuoteType).toBe('getQuoteType=2');
    expect(lines.bars).toBe('bars=2 2 2 ibm=135.97 default=null contains=true/false time=2013-10-07T09:31:00.000Z');
    expect(lines.barsIteration).toBe('barsIteration=IBM:135.97 SPY:144.77');
    expect(lines.sliceIteration).toBe('sliceIteration=IBM:TradeBar SPY:TradeBar');
    expect(lines.tryGetValue).toBe('tryGetValue=true TradeBar false null'); // an out parameter comes back as [found, value]
    expect(lines.containsKeyString).toBe('containsKeyString=true false true');
    expect(lines.indexer).toBe('indexer=144.77'); // slice['SPY'], Python's slice["SPY"]
    expect(lines.empties).toBe('empties=splits=0 dividends=0 delistings=0 changes=0 ticks=0 chains=0/0 margin=0');
    // a TradeBar and a Slice built in JavaScript, merged into the engine's slice
    expect(lines.merge).toBe('merge=other=1 before=2 after=3 msft=true close=30.5 inBars=true keys=IBM,MSFT,SPY');
    expect(r.find(/^end /)).toBe('end lines=15 failed=0');
  }, 180_000);
  test('data classes workbench: TradeBar, QuoteBar, Bar and Tick built in JavaScript in every constructor form, updated, cloned, collapsed, parsed from a csv line, and fed to a consolidator and an indicator', async () => {
    const r = await runStrategy('DataClassesWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^data /).map((l) => [/^data (\w+)=/.exec(l)[1], l.slice(5)]));
    expect(lines.tradeBar).toBe('tradeBar=10/12/9/11/500 price=11 value=11 period=1 end=2013-10-07T09:32:00.000Z true');
    expect(lines.tradeBarPeriod).toBe('tradeBarPeriod=60 end=2013-10-07T10:31:00.000Z');
    expect(lines.tradeBarUpdate).toBe('tradeBarUpdate=10/13/8/8/650'); // update(lastTrade, bid, ask, volume, ...) moves high, low, close and adds volume
    expect(lines.tradeBarClone).toBe('tradeBarClone=11 true true fillForward=true/false');
    expect(lines.tradeBarString).toBe('tradeBarString=SPY: O: 10 H: 12 L: 9 C: 11 V: 500');
    expect(lines.tradeBarEmpty).toBe('tradeBarEmpty=true 0 1');
    expect(lines.quoteBar).toBe('quoteBar=bid=10.5 ask=10.7 close=10.6 price=10.6 open=10.1 sizes=300/400 true'); // the mid of bid and ask
    expect(lines.quoteBarCollapse).toBe('quoteBarCollapse=TradeBar 10.1/11.1/9.1/10.6 volume=0');
    expect(lines.quoteBarUpdate).toBe('quoteBarUpdate=bid=10/10/9.8/9.8 ask=10.4 close=10.1 sizes=120/200');
    expect(lines.quoteBarOneSided).toBe('quoteBarOneSided=bid=null close=10.7 open=10.2'); // a null side is accepted and the other side gives the prices
    expect(lines.bar).toBe('bar=10/12/8.5/8.5');
    // LEAN's (time, symbol, last, bid, ask) constructor makes a quote tick; a quote without sizes is not valid, open interest is
    expect(lines.tickTrade).toBe('tickTrade=Quote last=10.5 value=10.5 bid=10.4 ask=10.6 valid=false true');
    expect(lines.tickQuote).toBe('tickQuote=Quote bid=10.4 ask=10.6 value=10.5 valid=false');
    expect(lines.tickOpenInterest).toBe('tickOpenInterest=OpenInterest value=1234 valid=true');
    // setValue copies the last price into the value (not the reverse), the exchange code P reads back as ARCA
    expect(lines.tickFields).toBe('tickFields=0 q=7 ex=ARCA cond=12 susp=true valid=false end=2013-10-07T09:31:00.000Z SPY: Price: 0 Quantity: 7');
    expect(lines.tickCopy).toBe('tickCopy=10.5 10.4 10.6 true');
    expect(lines.tickUpdate).toBe('tickUpdate=11 10.9/11.1 q=5 sizes=50/60');
    expect(lines.parse).toBe('parse=2013-10-07T09:30:00.000Z 144.7644/144.8422/144.7471/144.7731/944284 SPY'); // the equity line scaled by 10000
    expect(lines.parseEquity).toBe('parseEquity=2013-10-07T09:31:00.000Z 144.79');
    expect(lines.consolidator).toBe('consolidator=emitted=2 working=19/21 consolidatedClose=19');
    expect(lines.indicator).toBe('indicator=atr=true:5.44 sma=true:11.5');
    expect(r.find(/^end /)).toBe('end lines=21 failed=0');
  }, 180_000);
  test('security api workbench: prices, flags, the cache and dynamic data, the session, the exchange and its hours, symbol properties, subscriptions, the manager, a market price set by hand', async () => {
    const r = await runStrategy('SecurityApiWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^security /).map((l) => [/^security (\w+)=/.exec(l)[1], l.slice(9)]));
    expect(lines.prices).toBe('prices=price=145.02 close=145.02 open=145.05 high=145.06 low=145.02 volume=388690 bid=145.01x6361 ask=145.02x1157 oi=0 hasData=true');
    expect(lines.flags).toBe('flags=tradable=true delisted=false extended=false/true fillForward=true leverage=2/2 resolution=Minute type=Equity custom=false invested=false holdStock=false normalization=Adjusted');
    expect(lines.time).toBe('time=local=2013-10-07T10:00 exchangeLocal=2013-10-07T10:00 zone=America/New_York quote=USD');
    expect(lines.lastData).toBe('lastData=TradeBar 2013-10-07T10:00 145.02');
    expect(lines.cache).toBe('cache=trades=1 quotes=1 last=145.02 close=145.02 hasData=true/true typed=145.02');
    expect(lines.dynamicData).toBe('dynamicData=1 145.02 hasTrade=true typed=145.02');
    // the session builds once its window has a size (set in initialize): the day's OHLCV from the open; the window holds the working session
    expect(lines.session).toBe('session=pastSessions=1 ready=false open=144.76 high=145.15 low=144.61 close=145.02 volume=15188021 oi=0 end=2013-10-08T00:00 symbol=SPY');
    // five bars later, after the fixture reset the cache (which resets the session) and fed it bars of its own at 100
    expect(lines.sessionLater).toBe('sessionLater=pastSessions=1 open=100 high=145.03 low=99 close=144.99 volume=1650766 end=2013-10-08T00:00');
    expect(lines.exchange).toBe('exchange=open=true closingSoon=false dateIsOpen=true/false dateTimeIsOpen=true/false duringBar=true closingIn30=false daysPerYear=252');
    expect(lines.hours).toBe('hours=alwaysOpen=false open=true regular=6.5 nextClose=2013-10-07T16:00 nextOpen=2013-10-08T09:30 prevOpen=2013-10-07T09:30 nextDay=2013-10-08 prevDay=2013-10-04 isDateOpen=true firstOpen=2013-10-07T09:30 lastClose=2013-10-07T16:00 holidays=true zone=America/New_York');
    expect(lines.marketHours).toBe('marketHours=Monday open=9.5-16 extended=4-20 duration=6.5 segments=3 isOpenNow=true closedAll=false openAll=false');
    expect(lines.symbolProperties).toBe('symbolProperties=|USD|1|0.01|1||1|1|null'); // an equity: no description, lot 1, a cent tick, no minimum order size
    expect(lines.subscriptions).toBe('subscriptions=2 Quote:QuoteBar:Minute,Trade:TradeBar:Minute config=SPY fillForward=true');
    expect(lines.manager).toBe('manager=count=2 total=2 keys=IBM,SPY contains=true/false utc=2013-10-07T14:00 viaString=IBM');
    expect(lines.setMarketPrice).toBe('setMarketPrice=145.02->100.5->100.5'); // getLastData is now the bar set by hand
    expect(lines.cacheAddData).toBe('cacheAddData=100.5 afterReset=false/0');
    expect(lines.update).toBe('update=102.5 102.5');
    expect(lines.holdings).toBe('holdings=SPY qty=0 EquityHolding');
    expect(lines.string).toBe('string=SPY');
    expect(r.find(/^end /)).toBe('end lines=19 failed=0');
  }, 180_000);
  test('order ticket workbench: every field of the ticket, the order, the event and the response; every update helper on working orders; a boolean field through get(Boolean, field)', async () => {
    const r = await runStrategy('OrderTicketWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^ticket /).map((l) => [/^ticket (\w+)=/.exec(l)[1], l.slice(7)]));
    expect(lines.market).toBe('market=Filled qty=10 filled=10 remaining=0 avg=144.78 hasOrder=true type=Market secType=Equity tag=market time=2013-10-07T13:31 events=2 updates=0 cancel=true');
    expect(lines.marketFields).toBe('marketFields=refused: Unable to get field LimitPrice on order of type Market'); // LEAN's own refusal
    expect(lines.requests).toBe('requests=Submit Processed tag=market qty=10 recent=Submit response=true/false/true code=None id=1');
    expect(lines.stopLimitFields).toBe('stopLimitFields=Submitted stop=159.25 limit=160.7 remaining=10');
    expect(lines.litFields).toBe('litFields=Submitted trigger=130.3 limit=131.74');
    expect(lines.trailingFields).toBe('trailingFields=Submitted amount=0.05 stop=true');
    // get(field) is LEAN's Get<decimal>, which cannot cast the boolean; get(Boolean, field) is Get<bool> (a JavaScript constructor names the primitive type)
    expect(lines.trailingPercentage).toBe('trailingPercentage=plain=refused: Specified cast is not valid. typed=true');
    expect(lines.updates).toBe('updates=true:None true:None true:None true:None true:None true:None true:None');
    expect(lines.badUpdate).toBe('badUpdate=false InvalidOrderStatus Unable to update order with id 1 because it already has Fill');
    expect(lines.badOrder).toBe('badOrder=Invalid OrderQuantityZero false');
    expect(lines.order).toBe('order=Market Filled Buy qty=10 abs=10 price=144.78 value=1447.82 currency=USD marketable=true created=2013-10-07T13:31 lastFill=2013-10-07T13:31 lastUpdate=none canceled=none tif=GoodTilCanceledTimeInForce tag=market brokerIds=1 exchange=none getValue=1447.13 group=true');
    expect(lines.submission).toBe('submission=bid=144.77 ask=144.78 last=144.77'); // the prices at submission
    expect(lines.orderClone).toBe('orderClone=StopLimitOrder true true StopLimit');
    expect(lines.event).toBe('event=Filled id=2 order=1 Buy fill=10/10@144.78 USD fee=1USD qty=10 type=Market itm=false assignment=false limit=null/null/null trailing=null/null utc=2013-10-07T13:31 local=2013-10-07T13:31 ticket=true tag=market msg=true');
    expect(lines.eventStrings).toBe('eventStrings=10/07/2013 13:31:00 OID:1 SPY Filled Q:10 FQ:10 FP:$144.7817 OF:$1 USD | Time: 10/07/2013 13:31:00 OrderID: 1 Eve');
    // the seven updates were applied on the next step: prices, quantity, tags; the trailing amount; the update time set
    expect(lines.applied).toBe('applied=stop=173.66/176.55 qty=20 tag=fields status=UpdateSubmitted updates=4 litTrigger=115.77 litTag=lit retagged trailing=0.02 lastUpdate=set');
    expect(lines.cancel).toBe('cancel=true request=true tag=no longer needed');
    expect(lines.canceled).toBe('canceled=Canceled orderClosed=true canceledTime=set events=Submitted,UpdateSubmitted,UpdateSubmitted,CancelPending,Canceled recent=Cancel');
    expect(lines.open).toBe('open=2 tickets=4 byId=2');
    expect(r.find(/^end /)).toBe('end lines=19 failed=0 orders=4');
  }, 180_000);
  test('time zones workbench: an algorithm in London time over New York data, scheduled events at a London and a New York hour, the time keeper, the Time helpers, the Date kinds', async () => {
    const r = await runStrategy('TimeZonesWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^time /).map((l) => [/^time (\w+)=/.exec(l)[1], l.slice(5)]));
    expect(lines.init).toBe('init=zone=Europe/London time=2013-10-07T00:00 utc=2013-10-06T23:00 start=2013-10-07T00:00 end=2013-10-07T23:59'); // London midnight is 23:00 UTC (summer time)
    // the algorithm clock is London, the slice follows it, the bar and the security keep New York time
    expect(lines.firstBar).toBe('firstBar=algo=2013-10-07T14:31 utc=2013-10-07T13:31 sliceTime=2013-10-07T14:31 sliceUtc=2013-10-07T13:31 barTime=2013-10-07T09:30 barEnd=2013-10-07T09:31 securityLocal=2013-10-07T09:31 exchangeLocal=2013-10-07T09:31');
    expect(lines.timeKeeper).toBe('timeKeeper=utc=2013-10-07T13:31 tokyo=2013-10-07T22:31 ny=2013-10-07T09:31 nyZone=America/New_York sydney=2013-10-08T00:31');
    expect(lines.unix).toBe('unix=s=1381152660 ms=1381152660000 ns=1381152660000000000 back=2013-10-07T13:31/2013-10-07T13:31/2013-10-07T13:31 jsAgrees=true');
    expect(lines.bars).toBe('bars=start30=2013-10-07T14:01 end=2013-10-07T14:31 hourBarsInWeek=35'); // five days of seven hour bars
    expect(lines.days).toBe('days=london=2013-10-04T00:00,2013-10-07T00:00,2013-10-08T00:00,2013-10-09T00:00 tradeableCount=4 saturdayTradable=false mondayTradable=true');
    expect(lines.helpers).toBe('helpers=parse=2013-10-07/2013-10-07 max=2013-10-07T14:31 min=2013-10-07T13:31 abs=5 multiply=15 normalize=0.5 step=0.25 unixStamp=true range=ok fixStamp=2013-10-07T13:31');
    expect(lines.kinds).toBe('kinds=utcKindBack=2013-10-07T13:31 localDiffersFromUtc=true jsDateToUnix=1381152660 exchangeLocalOfJsDate=2013-10-07T16:00');
    expect(lines.dateRules).toBe('dateRules=2013-10-04,2013-10-07,2013-10-08,2013-10-09 week=2013-10-07,2013-10-14');
    // 10:00 New York and 15:00 London are the same instant, 14:00 UTC; the open plus one minute is 13:31 UTC
    expect(lines.timeRules).toBe('timeRules=2013-10-07T14:00 london=2013-10-07T14:00 open=2013-10-07T13:31');
    expect(r.all(/^fired /)).toEqual(['fired open+1 algo=2013-10-07T14:31 utc=2013-10-07T13:31', 'fired london15 algo=2013-10-07T15:00 utc=2013-10-07T14:00', 'fired newyork10 algo=2013-10-07T15:00 utc=2013-10-07T14:00']);
    expect(r.find(/^end /)).toBe('end lines=10 fired=3 failed=0 endTime=2013-10-07T21:00 endUtc=2013-10-07T20:00'); // the New York close, 16:00, is 21:00 in London
  }, 180_000);
  test('combo orders workbench: a butterfly of GOOG calls as a combo market, a combo limit updated into the market and a combo leg limit updated per leg; one updates other on the equity', async () => {
    const r = await runStrategy('ComboOrdersWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^combo /).map((l) => [/^combo (\w+)=/.exec(l)[1], l.slice(6)]));
    expect(lines.legs).toBe('legs=745x1@16.4 747.5x-2@15 750x1@13.55 combo=-0.05 expiry=2016-01-15 time=09:31');
    // three tickets in one group, filled together
    expect(lines.market).toBe('market=ComboMarket:2:Filled:g1 ComboMarket:-4:Filled:g1 ComboMarket:2:Filled:g1 group=q2/n3/dirBuy/abs2 orders=3 sameGroup=true');
    // the group limit sits five dollars under the combo price, the update request is applied at the next step (the first ticket carries UpdateSubmitted), and the fill comes later in the day
    expect(lines.limitPlaced).toBe('limitPlaced=ComboLimit:2:Submitted:g2 ComboLimit:-4:Submitted:g2 ComboLimit:2:Submitted:g2 combo=0.1 limit=-4.9');
    expect(lines.limitUpdated).toBe('limitUpdated=None limit=-4.9 before=ComboLimit:2:Submitted:g2 ComboLimit:-4:Submitted:g2 ComboLimit:2:Submitted:g2');
    expect(lines.limitAfter).toBe('limitAfter=ComboLimit:2:UpdateSubmitted:g2 ComboLimit:-4:Submitted:g2 ComboLimit:2:Submitted:g2 fills=0,0,0 limit=1 combo=0.15');
    // a price per leg, away from the market, then updated to a marketable one; every fill respects its leg limit
    expect(lines.legLimitPlaced).toBe('legLimitPlaced=ComboLegLimit:2:Submitted:g3 ComboLegLimit:-4:Submitted:g3 ComboLegLimit:2:Submitted:g3 limits=11.83,20.02,9.83');
    expect(lines.legLimitUpdated).toBe('legLimitUpdated=None:11.83 None:20.02 None:9.83');
    expect(lines.legLimitAfter).toBe('legLimitAfter=ComboLegLimit:2:Filled:g3 ComboLegLimit:-4:Filled:g3 ComboLegLimit:2:Filled:g3 fills=2,-4,2 underLimit=true');
    // one updates other: the take profit fills, the stop loss is canceled
    expect(lines.ouo).toBe('ouo=Limit:-10:Submitted:g- StopMarket:-20:Submitted:g- links=OneUpdatesOther OneUpdatesOther waiting=false,false count=2');
    expect(lines.ouoAfter).toBe('ouoAfter=Limit:-10:Filled:g- StopMarket:-20:Canceled:g- stopQuantity=-20 tags=Take profit|Stop loss');
    expect(lines.tickets).toBe('tickets=12 groups=4 comboTypes=ComboLegLimit,ComboLimit,ComboMarket');
    expect(lines.fills).toBe('fills=1:Filled:2:14:31 2:Filled:-4:14:31 3:Filled:2:14:31 7:Filled:2:14:39 8:Filled:-4:14:39 9:Filled:2:14:39 10:Filled:10:14:41 11:Filled:-10:14:42 4:Filled:2:15:18 5:Filled:-4:15:18 6:Filled:2:15:18');
    expect(r.find(/^end /)).toBe('end lines=12 failed=0 orders=12 invested=true');
  }, 180_000);
  test('universe settings workbench: raw prices, extended hours, no fill forward, a leverage of three and a week-start schedule reach every member; an added security initializer sets the models', async () => {
    const r = await runStrategy('UniverseSettingsWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^us /).map((l) => [/^us (\w+)=/.exec(l)[1], l.slice(3)]));
    expect(lines.settings).toBe('settings=res=Daily ext=true norm=Raw ff=false lev=3 min=2 async=false mapping=OpenInterest depth=0 types=null scheduled=true');
    expect(lines.scheduleDates).toBe('scheduleDates=2014-03-31'); // the only week start inside the range
    const member = 'configs=1 res=Daily ext=true norm=Raw ff=false mapping=OpenInterest depth=0 lev=3 fee=ConstantFeeModel/1.25 slip=ConstantSlippageModel ext2=true tradable=true';
    for (const s of ['AAPL', 'IBM', 'SPY']) expect(lines[`member${s}`]).toBe(`member${s}=${member}`);
    expect(lines.universe).toBe('universe=count=1 symbol=FUNDAMENTALUNIVERSE-USA-0000000001-<id> res=Daily lev=3 members=AAPL+IBM+SPY selected=AAPL+IBM+SPY configRes=Daily type=FundamentalUniverse');
    // LEAN's data manager asks a scheduled universe once at the start with no rows, then on the schedule
    expect(lines.selections).toBe('selections=2014-03-25:/0 2014-03-31:AAPL+IBM+SPY/7072');
    expect(lines.changes).toBe('changes=2014-03-31:+AAPL+IBM+SPY-');
    // the added initializer runs after the brokerage one (leverage two, no price yet); the universe then applies its own leverage
    expect(lines.initialized).toBe('initialized=AAPL:2:false IBM:2:false SPY:2:false');
    expect(r.find(/^end /)).toBe('end lines=9 failed=0 securities=AAPL+IBM+SPY active=AAPL+IBM+SPY');
  }, 180_000);
  test('algorithm miscellany workbench: an option universe chained to a manual universe, optionChain() and its filters, removeOptionContract, Heikin-Ashi, filtered identity, the static consolidator factory, deregistration, typed history, link()', async () => {
    const r = await runStrategy('AlgorithmMiscWorkbench');
    ok(r);
    expect(r.all(/^failed /)).toEqual([]);
    const lines = Object.fromEntries(r.all(/^misc /).map((l) => [/^misc (\w+)=/.exec(l)[1], l.slice(5)]));
    expect(lines.addUniverseOptions).toBe('addUniverseOptions=universe=GOOG-ONLY type=UserDefinedUniverse');
    expect(lines.heikinAshi).toBe('heikinAshi=HA(GOOG_min) ready=false');
    expect(lines.filteredIdentity).toBe('filteredIdentity=close(GOOG_min) ready=false');
    expect(lines.createConsolidator).toBe('createConsolidator=TradeBarConsolidator input=TradeBar output=TradeBar');
    expect(lines.link).toBe('link=refused: Unexpected command type: Dictionary`2'); // upstream wants a Command or an anonymous type
    // the universe file of the day: twelve expiries, half calls, the greeks on most rows, the strategy filters
    expect(lines.optionChain).toBe('optionChain=count=2192 underlying=GOOG expiries=12:2015-12-24..2018-01-19 calls=1096 atm=38 butterflies=3 withGreeks=1808');
    expect(lines.typedHistory).toBe('typedHistory=slices=3 first=749.32 keys=GOOG');
    expect(lines.subscribedContracts).toBe('subscribedContracts=seen=20 active=20'); // one strike either side of the money, thirty days: ten expiries of a call and a put
    expect(lines.removeOptionContract).toBe('removeOptionContract=GOOG 151224C00747500 removed=true');
    expect(lines.indicatorsBefore).toBe('indicatorsBefore=ha=9 ready=true open<close=true fi=9 fiValue=false consolidated=1');
    expect(lines.deregister).toBe('deregister=ha=9 fi=9 consolidated=1');
    // nothing updates after deregistration; the chain filter adds the removed contract back at the next selection
    expect(lines.indicatorsAfter).toBe('indicatorsAfter=ha=9 fi=9 consolidated=1 removedStillActive=true removedListed=true');
    expect(r.find(/^end /)).toBe('end lines=12 failed=0 minutes=211 contracts=20');
  }, 180_000);
});
