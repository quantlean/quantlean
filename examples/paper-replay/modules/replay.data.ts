// Replay data provider: pushes the LEAN minute trade/quote bars of the subscribed equities from the data folder on a manual
// clock (one engine step per minute bar, ten-minute pulses outside market hours and across days without data). The engine
// time follows the data, so a paper deployment replays a historical week with the live code path (PaperBrokerage, commands,
// live results).
//   REPLAY_START / REPLAY_END  ISO dates of the exchange calendar days to replay (default 2013-10-07 .. 2013-10-11)
//   REPLAY_HOLD=1              keep the deployment running after the last bar until `quantlean live stop`
//   REPLAY_PULSE_MINUTES       minutes between clock pulses when there is no bar to push (default 10)
import * as fs from 'node:fs';
import * as path from 'node:path';
import { LeanDataProvider, readLeanCsv, zonedTimeToUtc } from 'quantlean/live';
import type { LiveEngine, LiveSubscription, TradeBarInput, QuoteBarInput, HistoryRequestSnapshot, HistoryAnswer } from 'quantlean/types/live';

const DAY = 86_400_000;
const MINUTE = 60_000;
const PULSE = Number(process.env.REPLAY_PULSE_MINUTES ?? 10) * MINUTE;
const ZONE = 'America/New_York';

export default class ReplayDataProvider extends LeanDataProvider {
  clock = 'manual' as const;
  start_ = Date.UTC(2013, 9, 7);
  end_ = Date.UTC(2013, 9, 11);
  hold = process.env.REPLAY_HOLD === '1';
  days = 0;
  bars = 0;
  stepsSinceYield = 0;

  initialize(engine: LiveEngine): void {
    super.initialize(engine);
    if (process.env.REPLAY_START) this.start_ = Date.parse(process.env.REPLAY_START);
    if (process.env.REPLAY_END) this.end_ = Date.parse(process.env.REPLAY_END);
    engine.setTime(zonedTimeToUtc(this.start_, ZONE)); // the algorithm clock starts at midnight New York of the first day
  }

  async start(): Promise<void> {
    let clock = zonedTimeToUtc(this.start_, ZONE);
    // pulses: the clock moves and the engine steps (scheduled events, a universe selection at midnight) without data
    const pulseTo = (until: number) => { for (let t = clock + PULSE; t <= until; t += PULSE) { this.engine.setTime(t); this.engine.step(); clock = t; } };
    for (let day = this.start_; day <= this.end_; day += DAY) {
      // reach the day's midnight before reading it: a universe selection at midnight subscribes the securities the day carries
      const midnight = zonedTimeToUtc(day, ZONE);
      if (midnight > clock) pulseTo(midnight);
      if (this.engine.state?.finished) return;
      let slots = this.loadDay(day);
      if (!slots.size) { pulseTo(zonedTimeToUtc(day + DAY, ZONE) - PULSE); continue; } // a weekend, or nothing subscribed yet
      this.days++;
      let ends = [...slots.keys()].sort((a, b) => a - b);
      pulseTo(ends[0] - 1);
      let subscribed = this.subscriptions.size;
      let lastEnd = ends[0];
      for (let i = 0; i < ends.length; i++) {
        const end = ends[i];
        lastEnd = end;
        this.engine.setTime(end);
        for (const [id, data] of slots.get(end)!) {
          if (data.trade.length) this.pushTradeBars(id, data.trade, { exchangeTime: true });
          if (data.quote.length) this.pushQuoteBars(id, data.quote, { exchangeTime: true });
          this.bars++;
        }
        this.engine.step();
        if (this.engine.state?.finished) return;
        // a manual clock steps the engine from one JavaScript job; the proxies the strategy dropped are released only when
        // that job ends, so the loop yields to the event loop every fifty steps (the bridge collects between steps)
        if (++this.stepsSinceYield >= 50) { this.stepsSinceYield = 0; await new Promise((r) => setImmediate(r)); }
        if (this.subscriptions.size !== subscribed) {
          // a security added (or removed) during the day: like a real feed, its bars start (or stop) from this minute on
          subscribed = this.subscriptions.size;
          slots = this.loadDay(day);
          ends = [...slots.keys()].filter((e) => e > end).sort((a, b) => a - b);
          i = -1;
        }
      }
      clock = lastEnd;
      await new Promise((r) => setImmediate(r)); // let the host deliver logs and commands between days
    }
    this.engine.log(`replay: pushed ${this.bars} bar slots over ${this.days} days`);
    if (!this.hold) this.engine.stop();
  }

  /** `quantlean data download --data-provider-historical replay`: minute bars of an equity from another LEAN data folder (REPLAY_SOURCE) */
  async getHistory(request: HistoryRequestSnapshot): Promise<HistoryAnswer> {
    if (request.symbol.securityType !== 'Equity' || request.resolution !== 'Minute') return null;
    const source = process.env.REPLAY_SOURCE ?? this.engine.dataFolder;
    const folder = path.join(source, 'equity', request.symbol.market.toLowerCase(), 'minute', request.symbol.value.toLowerCase());
    const suffix = request.tickType === 'Quote' ? 'quote' : 'trade';
    const bars: Array<TradeBarInput | QuoteBarInput> = [];
    const startDay = Date.UTC(...dayParts(request.start, request.exchangeTimeZone));
    const endDay = Date.UTC(...dayParts(request.end - 1, request.exchangeTimeZone));
    for (let day = startDay; day <= endDay; day += DAY) {
      for (const line of readLeanCsv(path.join(folder, `${stamp(day)}_${suffix}.zip`))) {
        const f = line.split(',').map(Number);
        if (suffix === 'trade') bars.push({ time: day + f[0], open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000, volume: f[5] });
        else bars.push({ time: day + f[0], bid: f[4] ? { open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000 } : undefined, lastBidSize: f[5], ask: f[9] ? { open: f[6] / 10000, high: f[7] / 10000, low: f[8] / 10000, close: f[9] / 10000 } : undefined, lastAskSize: f[10] });
      }
    }
    return { bars, exchangeTime: true };
  }

  /** bar end time (exchange wall clock as UTC ms) → symbol id → bars of that minute */
  private loadDay(day: number): Map<number, Map<string, { trade: TradeBarInput[]; quote: QuoteBarInput[] }>> {
    const slots = new Map<number, Map<string, { trade: TradeBarInput[]; quote: QuoteBarInput[] }>>();
    for (const [id, configs] of this.subscriptions) {
      const sub = configs[0] as LiveSubscription;
      if (sub.securityType !== 'Equity') continue;
      const folder = path.join(this.engine.dataFolder, 'equity', sub.market.toLowerCase(), 'minute', sub.value.toLowerCase());
      const wantQuote = configs.some((c) => c.tickType === 'Quote');
      for (const line of readLeanCsv(path.join(folder, `${stamp(day)}_trade.zip`))) {
        const f = line.split(',').map(Number);
        const end = zonedTimeToUtc(day + f[0] + MINUTE, ZONE);
        slot(slots, end, id).trade.push({ time: day + f[0], open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000, volume: f[5] });
      }
      if (wantQuote) {
        for (const line of readLeanCsv(path.join(folder, `${stamp(day)}_quote.zip`))) {
          const f = line.split(',').map(Number);
          const end = zonedTimeToUtc(day + f[0] + MINUTE, ZONE);
          slot(slots, end, id).quote.push({ time: day + f[0], bid: f[4] ? { open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000 } : undefined, lastBidSize: f[5], ask: f[9] ? { open: f[6] / 10000, high: f[7] / 10000, low: f[8] / 10000, close: f[9] / 10000 } : undefined, lastAskSize: f[10] });
        }
      }
    }
    return slots;
  }
}

function slot(slots: Map<number, Map<string, { trade: TradeBarInput[]; quote: QuoteBarInput[] }>>, end: number, id: string) {
  let byId = slots.get(end);
  if (!byId) slots.set(end, (byId = new Map()));
  let entry = byId.get(id);
  if (!entry) byId.set(id, (entry = { trade: [], quote: [] }));
  return entry;
}

const stamp = (day: number) => { const d = new Date(day); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`; };

/** [year, month index, day] of a UTC instant in a time zone */
function dayParts(utcMs: number, timeZone: string): [number, number, number] {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return [get('year'), get('month') - 1, get('day')];
}
