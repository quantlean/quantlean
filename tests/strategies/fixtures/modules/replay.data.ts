// Replay data provider: pushes LEAN minute (or second) trade/quote bars, ticks and open interest of the subscribed securities from the data
// folder, driving the engine on a manual clock (one step per minute bar, hourly pulses outside market hours and across days
// without data, the day's subscriptions read once the clock has reached its midnight). Equities follow the session filter
// of a real feed; every other asset class (options, futures, forex, crypto, cfd, index) is read through the zip path and
// entry name the engine describes with the subscription (dataPath/dataEntry). Used by tests/live and as the template for
// custom live data providers (see docs/09-live.md).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { LeanDataProvider, readLeanCsv, readZipEntries, zonedTimeToUtc } from 'quantlean/live';
import type { LiveEngine, LiveSubscription, TradeBarInput, QuoteBarInput, TickInput, HistoryRequestSnapshot, HistoryAnswer } from 'quantlean/types/live';

const DAY = 86_400_000;
const MINUTE = 60_000;
const SECOND = 1000;
const HOUR = 3_600_000;
const PULSE = Number(process.env.QC_REPLAY_PULSE_MINUTES ?? 10) * MINUTE; // clock pulses without data

export default class ReplayDataProvider extends LeanDataProvider {
  clock = 'manual' as const;
  start_ = Date.UTC(2013, 9, 7); // local calendar days (exchange time) of the replay
  end_ = Date.UTC(2013, 9, 11);
  hold = process.env.QC_REPLAY_HOLD === '1'; // keep the engine waiting after the last bar (tests `quantlean live stop`)
  days = 0;
  bars = 0;
  stepsSinceYield = 0;

  initialize(engine: LiveEngine): void {
    super.initialize(engine);
    // QC_REPLAY_TRACE=1 logs every subscription as the engine describes it (the data folder path and entry it maps to)
    if (process.env.QC_REPLAY_TRACE === '1') this.onSubscribe = (config: LiveSubscription) => this.engine.log(`replay: subscribe ${JSON.stringify(config)}`);
    if (process.env.QC_REPLAY_START) this.start_ = Date.parse(process.env.QC_REPLAY_START);
    if (process.env.QC_REPLAY_END) this.end_ = Date.parse(process.env.QC_REPLAY_END);
    // the algorithm clock starts at midnight New York of the first day
    engine.setTime(zonedTimeToUtc(this.start_, 'America/New_York'));
  }

  async start(): Promise<void> {
    let clock = zonedTimeToUtc(this.start_, 'America/New_York');
    const pulseTo = (until: number) => {
      // hourly pulses: the clock moves and the engine steps (scheduled events, universe selection at midnight) without data
      for (let t = clock + PULSE; t <= until; t += PULSE) { this.engine.setTime(t); this.engine.step(); clock = t; }
    };
    for (let day = this.start_; day <= this.end_; day += DAY) {
      // the clock reaches the day's midnight before the day is read: a universe selection at midnight subscribes the
      // securities the day will carry, so a universe-only strategy gets its bars too
      const midnight = zonedTimeToUtc(day, 'America/New_York');
      if (midnight > clock) pulseTo(midnight);
      if (this.engine.state?.finished) return;
      let slots = this.loadDay(day);
      if (!slots.size) {
        // no subscription has data this day (a weekend, or nothing subscribed yet): the clock still crosses the day
        pulseTo(zonedTimeToUtc(day + DAY, 'America/New_York') - PULSE);
        continue;
      }
      this.days++;
      let ends = [...slots.keys()].sort((a, b) => a - b);
      let subscribed = this.subscriptions.size;
      pulseTo(ends[0] - 1);
      if (this.subscriptions.size !== subscribed) {
        // a selection before the session (an option chain picked at the first step of the day) subscribes streams the day
        // must carry from its first bar
        subscribed = this.subscriptions.size;
        slots = this.loadDay(day);
        ends = [...slots.keys()].sort((a, b) => a - b);
      }
      let lastEnd = ends[0];
      for (let i = 0; i < ends.length; i++) {
        const end = ends[i];
        lastEnd = end;
        this.engine.setTime(end);
        for (const [id, data] of slots.get(end)!) {
          if (data.trade.length) this.pushTradeBars(id, data.trade, { exchangeTime: !data.utc });
          if (data.quote.length) this.pushQuoteBars(id, data.quote, { exchangeTime: !data.utc });
          if (data.ticks?.length) this.pushTicks(id, data.ticks, { exchangeTime: !data.utc });
          this.bars++;
        }
        this.engine.step();
        if (this.engine.state?.finished) return;
        // a manual clock steps the engine from one JavaScript job; proxies the strategy dropped are released only when
        // that job ends, so the loop yields to the event loop now and then (the bridge collects between steps)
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
      // the last day's daily or hourly bar is delivered ten minutes after its close: give the clock that much before stopping
      if (this.coarseDay && day + DAY > this.end_) pulseTo(lastEnd + 10 * MINUTE);
      await new Promise((r) => setImmediate(r)); // let the host deliver logs/commands between days
    }
    this.engine.log(`replay: pushed ${this.bars} bar slots over ${this.days} days`);
    if (!this.hold) this.engine.stop();
  }

  /**
   * Historical data for `quantlean data download --data-provider-historical replay`: minute trade/quote bars of an equity read
   * from another LEAN data folder (QC_REPLAY_SOURCE, defaults to the workspace data folder). Times are the exchange wall clock.
   */
  async getHistory(request: HistoryRequestSnapshot): Promise<HistoryAnswer> {
    if (request.symbol.securityType !== 'Equity' || request.resolution !== 'Minute') return null;
    const source = process.env.QC_REPLAY_SOURCE ?? this.engine.dataFolder;
    const folder = path.join(source, 'equity', request.symbol.market.toLowerCase(), 'minute', request.symbol.value.toLowerCase());
    const suffix = request.tickType === 'Quote' ? 'quote' : 'trade';
    const bars: Array<TradeBarInput | QuoteBarInput> = [];
    // request.start/end are UTC; the files are named by the exchange calendar day
    const startDay = Date.UTC(...dayParts(request.start, request.exchangeTimeZone));
    const endDay = Date.UTC(...dayParts(request.end - 1, request.exchangeTimeZone));
    for (let day = startDay; day <= endDay; day += DAY) {
      const d = new Date(day);
      const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
      for (const line of readLeanCsv(path.join(folder, `${stamp}_${suffix}.zip`))) {
        const f = line.split(',').map(Number);
        if (suffix === 'trade') bars.push({ time: day + f[0], open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000, volume: f[5] });
        else bars.push({ time: day + f[0], bid: f[4] ? { open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000 } : undefined, lastBidSize: f[5], ask: f[9] ? { open: f[6] / 10000, high: f[7] / 10000, low: f[8] / 10000, close: f[9] / 10000 } : undefined, lastAskSize: f[10] });
      }
    }
    return { bars, exchangeTime: true };
  }

  /** end time (UTC ms) → symbol id → bars (local wall clock encoded as UTC, exchangeTime: true; or UTC instants when utc) */
  private loadDay(day: number): Map<number, Map<string, Slot>> {
    const slots = new Map<number, Map<string, Slot>>();
    const d = new Date(day);
    const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
    for (const [id, configs] of this.subscriptions) {
      const config: LiveSubscription = configs[0];
      const slot = (end: number) => {
        let m = slots.get(end);
        if (!m) slots.set(end, (m = new Map()));
        let e = m.get(id);
        if (!e) m.set(id, (e = { trade: [], quote: [], ticks: [], utc: false }));
        return e;
      };
      if (config.securityType !== 'Equity') { this.loadOther(day, stamp, configs, slot); continue; }
      // the subscription's resolution picks the folder: minute and second bars are pushed one bar a step, ticks are pushed
      // in the second they fall in (a step per second of the session; a step per tick would take hours)
      const resolution = config.resolution === 'Second' || config.resolution === 'Tick' ? config.resolution : 'Minute';
      const period = resolution === 'Second' ? SECOND : MINUTE;
      const zoned = (localMs: number) => zonedTimeToUtc(localMs, config.exchangeTimeZone);
      const folder = path.join(this.engine.dataFolder, 'equity', config.market.toLowerCase(), resolution.toLowerCase(), config.value.toLowerCase());
      // a symbol subscribed at Daily or Hour (the engine adds internal minute streams next to it) gets the minute bars when the
      // day has them, which LEAN aggregates; when the data folder has no minute file for the day, the bar of the daily (or
      // hourly) file is pushed as it closes, the way a bar feed delivers a completed bar
      const coarsest = configs.find((c) => c.resolution === 'Daily' || c.resolution === 'Hour')?.resolution as 'Daily' | 'Hour' | undefined;
      if (coarsest && !fs.existsSync(path.join(folder, `${stamp}_trade.zip`))) {
        // the day's close is the end of the last hourly bar when the folder has hourly data (an early close is 13:00), else 16:00
        const hours = this.coarseRows(config, 'Hour', stamp);
        const close = hours.length ? hours[hours.length - 1].ms + HOUR : 16 * HOUR;
        for (const row of this.coarseRows(config, coarsest, stamp)) {
          const barPeriod = coarsest === 'Daily' ? DAY : HOUR;
          const localStart = day + row.ms;
          const end = coarsest === 'Daily' ? day + close : localStart + barPeriod;
          // the bar is pushed a second before it completes and the clock then steps onto its end; LEAN live hands a daily or
          // hourly bar to the algorithm ten minutes after its end (LiveFillForwardEnumerator), so it arrives on the next pulse
          slot(zoned(end - SECOND)).trade.push({ time: localStart, period: barPeriod, open: row.o / 10000, high: row.h / 10000, low: row.l / 10000, close: row.c / 10000, volume: row.v });
          slot(zoned(end));
          this.coarseDay = true;
        }
        continue;
      }
      const wantTrade = configs.some((c) => c.tickType === 'Trade');
      const wantQuote = configs.some((c) => c.tickType === 'Quote');
      // a feed honoring the subscription: no pre/post market bars unless extended hours were requested (LEAN live would
      // otherwise update the security price with them, which a backtest never sees)
      const extended = configs.some((c) => c.extendedMarketHours);
      const inSession = (msSinceMidnight: number) => extended || (msSinceMidnight >= 9.5 * 3_600_000 && msSinceMidnight < 16 * 3_600_000);
      if (resolution === 'Tick') {
        // trade rows: ms, price, quantity, exchange, sale condition, suspicious; quote rows: ms, bid, bid size, ask, ask size, exchange, sale condition, suspicious
        const secondEnd = (ms: number) => zoned(day + Math.floor(ms / SECOND) * SECOND + SECOND);
        if (wantTrade) {
          for (const line of readLeanCsv(path.join(folder, `${stamp}_trade.zip`))) {
            const f = line.split(',');
            const ms = Number(f[0]);
            if (!inSession(ms)) continue;
            slot(secondEnd(ms)).ticks.push({ time: day + ms, type: 'trade', price: Number(f[1]) / 10000, quantity: Number(f[2]) });
          }
        }
        if (wantQuote && fs.existsSync(path.join(folder, `${stamp}_quote.zip`))) {
          for (const line of readLeanCsv(path.join(folder, `${stamp}_quote.zip`))) {
            const f = line.split(',');
            const ms = Number(f[0]);
            if (!inSession(ms)) continue;
            slot(secondEnd(ms)).ticks.push({ time: day + ms, type: 'quote', bidPrice: Number(f[1]) / 10000, bidSize: Number(f[2]), askPrice: Number(f[3]) / 10000, askSize: Number(f[4]) });
          }
        }
        continue;
      }
      if (wantTrade) {
        for (const line of readLeanCsv(path.join(folder, `${stamp}_trade.zip`))) {
          const [ms, o, h, l, c, v] = line.split(',').map(Number);
          if (!inSession(ms)) continue;
          const localStart = day + ms;
          slot(zoned(localStart + period)).trade.push({ time: localStart, period, open: o / 10000, high: h / 10000, low: l / 10000, close: c / 10000, volume: v });
        }
      }
      if (wantQuote && fs.existsSync(path.join(folder, `${stamp}_quote.zip`))) {
        for (const line of readLeanCsv(path.join(folder, `${stamp}_quote.zip`))) {
          const f = line.split(',').map(Number);
          if (!inSession(f[0])) continue;
          const localStart = day + f[0];
          const bid = f[4] ? { open: f[1] / 10000, high: f[2] / 10000, low: f[3] / 10000, close: f[4] / 10000 } : undefined;
          const ask = f[9] ? { open: f[6] / 10000, high: f[7] / 10000, low: f[8] / 10000, close: f[9] / 10000 } : undefined;
          slot(zoned(localStart + period)).quote.push({ time: localStart, period, bid, lastBidSize: f[5], ask, lastAskSize: f[10] });
        }
      }
    }
    return slots;
  }

  private coarseDay = false;
  private coarseFiles = new Map<string, Map<string, Array<{ ms: number; o: number; h: number; l: number; c: number; v: number }>>>();

  /** the rows of a daily or hourly equity file ("yyyyMMdd HH:mm,open,high,low,close,volume" for the whole history) that fall on a day */
  private coarseRows(config: LiveSubscription, resolution: 'Daily' | 'Hour', stamp: string): Array<{ ms: number; o: number; h: number; l: number; c: number; v: number }> {
    const file = path.join(this.engine.dataFolder, 'equity', config.market.toLowerCase(), resolution.toLowerCase(), `${config.value.toLowerCase()}.zip`);
    let byDay = this.coarseFiles.get(file);
    if (!byDay) {
      byDay = new Map();
      if (fs.existsSync(file)) {
        for (const line of readLeanCsv(file)) {
          const f = line.split(',');
          const [date, hhmm] = f[0].split(' ');
          const [hh, mm] = hhmm.split(':').map(Number);
          let rows = byDay.get(date);
          if (!rows) byDay.set(date, (rows = []));
          rows.push({ ms: (hh * 60 + mm) * MINUTE, o: Number(f[1]), h: Number(f[2]), l: Number(f[3]), c: Number(f[4]), v: Number(f[5]) });
        }
      }
      this.coarseFiles.set(file, byDay);
    }
    return byDay.get(stamp) ?? [];
  }

  /**
   * Any other asset class, one stream per subscribed config: the zip and entry the engine named for the stream, the day's
   * stamp in place of "{date}", prices divided by the stream's scale. Times in the file are the data time zone (UTC for
   * forex and crypto, the exchange zone for the rest), so they are pushed as UTC instants; every row of the file is pushed.
   */
  private loadOther(day: number, stamp: string, configs: LiveSubscription[], slot: (end: number) => Slot): void {
    for (const config of configs) {
      if (config.resolution !== 'Minute' || !config.dataPath) continue;
      const file = path.join(this.engine.dataFolder, config.dataPath.replace('{date}', stamp));
      if (!fs.existsSync(file)) continue;
      const entry = readZipEntries(file)[config.dataEntry.replace('{date}', stamp)];
      if (!entry) continue;
      const scale = config.priceScale || 1;
      // every row of the file is pushed: these markets have sessions of their own (a future trades around the clock, an
      // index option from 08:30 Chicago) and LEAN live takes whatever the feed sends, in or out of the regular session
      for (const line of new TextDecoder().decode(entry).split(/\r?\n/)) {
        if (!line.length) continue;
        const f = line.split(',').map(Number);
        const start = zonedTimeToUtc(day + f[0], config.dataTimeZone);
        const s = slot(start + MINUTE);
        s.utc = true;
        if (config.tickType === 'Trade') s.trade.push({ time: start, open: f[1] / scale, high: f[2] / scale, low: f[3] / scale, close: f[4] / scale, volume: f[5] });
        else if (config.tickType === 'Quote') {
          s.quote.push({ time: start, bid: f[4] ? { open: f[1] / scale, high: f[2] / scale, low: f[3] / scale, close: f[4] / scale } : undefined, lastBidSize: f[5], ask: f[9] ? { open: f[6] / scale, high: f[7] / scale, low: f[8] / scale, close: f[9] / scale } : undefined, lastAskSize: f[10] });
        } else if (config.tickType === 'OpenInterest') s.ticks.push({ time: start, type: 'openInterest', price: f[1] });
      }
    }
  }
}

type Slot = { trade: TradeBarInput[]; quote: QuoteBarInput[]; ticks: TickInput[]; utc: boolean };

/** [year, month index, day] of a UTC instant in a time zone */
function dayParts(utcMs: number, timeZone: string): [number, number, number] {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return [get('year'), get('month') - 1, get('day')];
}
