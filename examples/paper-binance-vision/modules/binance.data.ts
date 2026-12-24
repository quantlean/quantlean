// Binance over plain HTTPS (no websocket, no API key):
//   history: Binance Vision archives, https://data.binance.vision/data/spot/{daily|monthly}/klines/{SYMBOL}/{interval}/{SYMBOL}-{interval}-{date}.zip
//            (one CSV per file: openTime, open, high, low, close, volume, closeTime, quoteVolume, trades, takerBuyBase, takerBuyQuote, ignore;
//            openTime in ms, in microseconds from 2025 on)
//   live:    https://data-api.binance.vision/api/v3/klines?symbol={SYMBOL}&interval=1m&limit=3 polled every BINANCE_POLL_MS (default 10 s),
//            the closed candles are pushed as trade bars (data-api.binance.vision is the public market data mirror of api.binance.com)
// Symbols are LEAN crypto tickers on the binance market (BTCUSDT); the engine's Daily/Hour/Minute resolutions map to 1d/1h/1m.
import { LeanDataProvider, readZipEntries } from 'quantlean/live';
import type { LiveSubscription, TradeBarInput, HistoryRequestSnapshot, HistoryAnswer } from 'quantlean/types/live';

const VISION = 'https://data.binance.vision/data/spot';
const API = 'https://data-api.binance.vision/api/v3/klines';
const INTERVALS: Record<string, string> = { Minute: '1m', Hour: '1h', Daily: '1d' };
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const ms = (t: number) => (t > 1e14 ? Math.round(t / 1000) : t); // microseconds in the 2025+ archives

/** one kline row (CSV fields or the JSON array of the API) → trade bar */
const toBar = (f: (string | number)[], periodMs: number): TradeBarInput => ({ time: ms(Number(f[0])), period: periodMs, open: Number(f[1]), high: Number(f[2]), low: Number(f[3]), close: Number(f[4]), volume: Number(f[5]) });

async function fetchArchive(url: string): Promise<TradeBarInput[] | null> {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Binance Vision ${response.status} for ${url}`);
  const entries = readZipEntries(new Uint8Array(await response.arrayBuffer()));
  const csv = Buffer.from(Object.values(entries)[0] ?? new Uint8Array()).toString('utf8');
  return csv.split('\n').filter((l) => l && !l.startsWith('open_time')).map((l) => toBar(l.split(','), 0));
}

export default class BinanceVisionDataProvider extends LeanDataProvider {
  clock = 'real' as const;
  private timer: NodeJS.Timeout | null = null;
  private lastPushed = new Map<string, number>();
  private pushed = 0;

  start(): void {
    const every = Number(process.env.BINANCE_POLL_MS ?? 10_000);
    void this.poll();
    this.timer = setInterval(() => void this.poll(), every);
    this.engine.log(`binance: polling ${API} every ${every} ms`);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.engine.log(`binance: ${this.pushed} bars pushed`);
  }

  private async poll(): Promise<void> {
    for (const [id, configs] of this.subscriptions) {
      const sub = configs[0] as LiveSubscription;
      const interval = INTERVALS[sub.resolution];
      if (sub.securityType !== 'Crypto' || !interval) continue;
      try {
        const response = await fetch(`${API}?${new URLSearchParams({ symbol: sub.value.toUpperCase(), interval, limit: '3' })}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rows: (string | number)[][] = await response.json();
        const now = Date.now();
        const periodMs = sub.resolution === 'Daily' ? DAY : sub.resolution === 'Hour' ? 3_600_000 : 60_000;
        const since = this.lastPushed.get(id) ?? 0;
        const closed = rows.filter((r) => Number(r[6]) < now && ms(Number(r[0])) > since).map((r) => toBar(r, periodMs));
        if (!closed.length) continue;
        this.lastPushed.set(id, closed[closed.length - 1].time as number);
        this.pushed += this.pushTradeBars(id, closed);
        this.engine.log(`binance: ${sub.value} +${closed.length} ${interval} bars, last close ${closed[closed.length - 1].close}`);
      } catch (e: any) {
        this.engine.log(`binance: ${sub.value}: ${e?.message ?? e}`);
      }
    }
  }

  /** `quantlean data download --data-provider-historical binance`: monthly archives, daily archives for the months Vision has not packed yet */
  async getHistory(request: HistoryRequestSnapshot): Promise<HistoryAnswer> {
    const interval = INTERVALS[request.resolution];
    if (request.symbol.securityType !== 'Crypto' || !interval || request.tickType !== 'Trade') return null;
    const symbol = request.symbol.value.toUpperCase();
    const bars: TradeBarInput[] = [];
    const first = new Date(request.start);
    for (let month = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1); month < request.end; ) {
      const d = new Date(month);
      const stamp = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
      const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      let rows = await fetchArchive(`${VISION}/monthly/klines/${symbol}/${interval}/${symbol}-${interval}-${stamp}.zip`);
      if (rows === null) {
        rows = [];
        for (let day = Math.max(month, Math.floor(request.start / DAY) * DAY); day < Math.min(next, request.end); day += DAY) {
          const dd = new Date(day);
          const daily = await fetchArchive(`${VISION}/daily/klines/${symbol}/${interval}/${symbol}-${interval}-${stamp}-${pad(dd.getUTCDate())}.zip`);
          if (daily) rows.push(...daily);
        }
      }
      for (const bar of rows) if ((bar.time as number) >= request.start && (bar.time as number) < request.end) bars.push({ ...bar, period: request.periodMs });
      this.engine?.log?.(`binance: ${symbol} ${interval} ${stamp}: ${rows.length} rows`);
      month = next;
    }
    return bars;
  }
}
