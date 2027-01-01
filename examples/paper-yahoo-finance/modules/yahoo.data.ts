// Yahoo Finance chart API over plain HTTPS (no websocket, no API key):
//   https://query2.finance.yahoo.com/v8/finance/chart/{SYMBOL}?interval=1m&range=1d  (or period1/period2 in Unix seconds)
// Live: polls the chart of every subscribed symbol every YAHOO_POLL_MS (default 15 s) and pushes the minute bars that
// are new since the last poll; the first poll pushes the latest bar of the session (YAHOO_BACKFILL=1 pushes the whole
// session, but the live feed of LEAN drops bars older than a few periods, so the strategy still sees the last ones only).
// Quotes carry no bid/ask, so only trade bars are pushed; the paper brokerage fills at the last trade price.
// History (`quantlean data download --data-provider-historical yahoo`): the same endpoint with period1/period2. Yahoo keeps
// 1m bars for ~30 days (7 days per request), 1h for ~2 years, 1d for the whole listing.
// Symbols: equities and ETFs by ticker (SPY), crypto as BTC-USD (LEAN BTCUSD), forex as EURUSD=X.
// Prices: the chart's `close` is split-adjusted by Yahoo (not dividend-adjusted), while LEAN stores raw prices and applies its
// own factor files. For a ticker without a factor file in the data folder that is consistent (no split is ever applied); next
// to a LEAN factor file of the same ticker the split would be applied twice. Intraday bars are raw.
import { LeanDataProvider, tzOffsetMs, zonedTimeToUtc } from 'quantlean/live';
import type { LiveSubscription, TradeBarInput, HistoryRequestSnapshot, HistoryAnswer } from 'quantlean/types/live';

const CHART = 'https://query2.finance.yahoo.com/v8/finance/chart/';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) quantlean-example', Accept: 'application/json' };
const INTERVALS: Record<string, string> = { Minute: '1m', Hour: '60m', Daily: '1d' };
const DAY = 86_400_000;

interface Chart { timestamps: number[]; open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[]; timeZone: string }

export function yahooSymbol(symbol: { value: string; securityType: string }): string {
  const v = symbol.value.toUpperCase();
  if (symbol.securityType === 'Crypto') { const quote = ['USDT', 'USDC', 'USD', 'EUR', 'GBP', 'BTC', 'ETH'].find((q) => v.endsWith(q) && v.length > q.length); return quote ? `${v.slice(0, -quote.length)}-${quote}` : v; }
  if (symbol.securityType === 'Forex') return `${v}=X`;
  if (symbol.securityType === 'Index') return `^${v}`;
  return v;
}

export async function fetchChart(symbol: string, params: Record<string, string>): Promise<Chart> {
  const url = `${CHART}${encodeURIComponent(symbol)}?${new URLSearchParams(params)}`;
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`Yahoo Finance ${response.status} for ${url}`);
  const json: any = await response.json();
  const result = json?.chart?.result?.[0];
  if (!result) throw new Error(`Yahoo Finance: ${json?.chart?.error?.description ?? 'empty answer'} for ${symbol}`);
  const quote = result.indicators?.quote?.[0] ?? {};
  return { timestamps: result.timestamp ?? [], open: quote.open ?? [], high: quote.high ?? [], low: quote.low ?? [], close: quote.close ?? [], volume: quote.volume ?? [], timeZone: result.meta?.exchangeTimezoneName ?? 'UTC' };
}

/** chart arrays → trade bars (UTC instants; Daily bars are moved to the exchange midnight of their session) */
export function toBars(chart: Chart, periodMs: number, daily: boolean): TradeBarInput[] {
  const bars: TradeBarInput[] = [];
  for (let i = 0; i < chart.timestamps.length; i++) {
    const close = chart.close[i];
    if (close == null || chart.open[i] == null) continue;
    let time = chart.timestamps[i] * 1000;
    // the session's midnight in the exchange zone: converted with the offset of that midnight, not of the bar's 09:30 (on the day
    // the clocks change the two differ by an hour, and the bar landed on the previous date)
    if (daily) { const local = time + tzOffsetMs(time, chart.timeZone); time = zonedTimeToUtc(Math.floor(local / DAY) * DAY, chart.timeZone); }
    bars.push({ time, period: periodMs, open: chart.open[i]!, high: chart.high[i] ?? close, low: chart.low[i] ?? close, close, volume: chart.volume[i] ?? 0 });
  }
  return bars;
}

export default class YahooFinanceDataProvider extends LeanDataProvider {
  clock = 'real' as const;
  private timer: NodeJS.Timeout | null = null;
  private lastPushed = new Map<string, number>();
  private polls = 0;
  private pushed = 0;

  start(): void {
    const every = Number(process.env.YAHOO_POLL_MS ?? 15_000);
    void this.poll();
    this.timer = setInterval(() => void this.poll(), every);
    this.engine.log(`yahoo: polling every ${every} ms`);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.engine.log(`yahoo: ${this.polls} polls, ${this.pushed} bars pushed`);
  }

  private async poll(): Promise<void> {
    this.polls++;
    for (const [id, configs] of this.subscriptions) {
      const sub = configs[0] as LiveSubscription;
      const interval = INTERVALS[sub.resolution];
      if (!interval) continue;
      try {
        const chart = await fetchChart(yahooSymbol(sub), { interval, range: sub.resolution === 'Daily' ? '5d' : '1d', includePrePost: String(sub.extendedMarketHours) });
        const periodMs = sub.resolution === 'Daily' ? DAY : sub.resolution === 'Hour' ? 3_600_000 : 60_000;
        let bars = toBars(chart, periodMs, sub.resolution === 'Daily');
        const since = this.lastPushed.get(id);
        if (since !== undefined) bars = bars.filter((b) => (b.time as number) > since);
        else if (process.env.YAHOO_BACKFILL !== '1') bars = bars.slice(-1);
        // the last bar of the chart is still forming: keep it for the next poll unless it is the only one
        if (bars.length > 1 && since !== undefined) bars = bars.slice(0, -1);
        if (!bars.length) continue;
        this.lastPushed.set(id, bars[bars.length - 1].time as number);
        this.pushed += this.pushTradeBars(id, bars);
        this.engine.log(`yahoo: ${sub.value} +${bars.length} bars up to ${new Date(bars[bars.length - 1].time as number).toISOString()}`);
      } catch (e: any) {
        this.engine.log(`yahoo: ${sub.value}: ${e?.message ?? e}`);
      }
    }
  }

  /** history for `quantlean data download` and for warm-up/history requests of a paper strategy */
  async getHistory(request: HistoryRequestSnapshot): Promise<HistoryAnswer> {
    const interval = INTERVALS[request.resolution];
    if (!interval || request.tickType !== 'Trade') return null;
    const symbol = yahooSymbol(request.symbol);
    const chunk = request.resolution === 'Minute' ? 7 * DAY : request.resolution === 'Hour' ? 700 * DAY : 36_500 * DAY;
    const bars: TradeBarInput[] = [];
    for (let from = request.start; from < request.end; from += chunk) {
      const to = Math.min(request.end, from + chunk);
      const chart = await fetchChart(symbol, { interval, period1: String(Math.floor(from / 1000)), period2: String(Math.ceil(to / 1000)), includePrePost: String(request.includeExtendedMarketHours) });
      for (const bar of toBars(chart, request.periodMs, request.resolution === 'Daily')) if ((bar.time as number) >= from && (bar.time as number) < to) bars.push(bar);
    }
    return bars;
  }
}
