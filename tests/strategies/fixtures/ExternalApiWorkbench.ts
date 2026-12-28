// External APIs from a strategy, with and without caching: custom data over a RemoteFile source (LEAN caches the file per
// URL in the cache folder, across backtests), a RemoteFile source with the date in the URL (one cached file per day), a Rest
// source (one request per day, never cached), download() each day (never cached), the CachedHttp module (object store,
// time-to-live in algorithm time), an authenticated request with headers, and an HTTP error. The test's API
// server counts every request and puts the count in each answer, so the values below tell a cached answer from a fresh one.
import { CachedHttp } from './modules/http-cache';

const BASE = process.env.QC_TEST_API_BASE ?? 'http://127.0.0.1:1';
const iso = (d: Date) => d.toISOString().slice(0, 10);

class LatestCsv extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource(`${BASE}/latest.csv`, SubscriptionTransportMedium.RemoteFile, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    const [stamp, value] = line.split(',');
    const point = new LatestCsv(); point.symbol = config.symbol; point.time = new Date(`${stamp}T00:00:00Z`); point.value = Number(value); return point;
  }
  defaultResolution(): Resolution { return Resolution.Daily; }
}

class DailyCsv extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource(`${BASE}/daily.csv?date=${iso(date)}`, SubscriptionTransportMedium.RemoteFile, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    const [stamp, value] = line.split(',');
    const point = new DailyCsv(); point.symbol = config.symbol; point.time = new Date(`${stamp}T00:00:00Z`); point.value = Number(value); return point;
  }
  defaultResolution(): Resolution { return Resolution.Daily; }
}

class RestQuote extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource(`${BASE}/rest/SPY?date=${iso(date)}`, SubscriptionTransportMedium.Rest, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line) return null!;
    const json = JSON.parse(line) as { time: string; value: number };
    const point = new RestQuote(); point.symbol = config.symbol; point.time = new Date(`${json.time}T00:00:00Z`); point.value = json.value; return point;
  }
  defaultResolution(): Resolution { return Resolution.Daily; }
}

export class ExternalApiWorkbench extends QCAlgorithm {
  private cache!: CachedHttp;
  private latest: number[] = [];
  private daily: number[] = [];
  private rest: number[] = [];
  private raw: number[] = [];
  private quotes: string[] = [];
  private lastDay = '';
  private withDownloads = true;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.addEquity('SPY', Resolution.Daily);
    const only = new RegExp(this.getParameter('only', '.')); // a bisection aid: which paths to exercise
    if (only.test('latest')) this.addData(LatestCsv, 'LATEST');
    if (only.test('daily')) this.addData(DailyCsv, 'DAILY');
    if (only.test('rest')) this.addData(RestQuote, 'REST');
    this.withDownloads = only.test('download');
    const ttlHours = Number(this.getParameter('ttlHours', '24'));
    this.cache = new CachedHttp(this, { ttl: ttlHours > 0 ? TimeSpan.fromHours(ttlHours) : TimeSpan.Zero, headers: { 'X-Api-Key': 'demo' } });
  }

  onData(data: Slice): void {
    for (const kvp of data.get(LatestCsv)) this.latest.push(kvp.value.value);
    for (const kvp of data.get(DailyCsv)) this.daily.push(kvp.value.value);
    for (const kvp of data.get(RestQuote)) this.rest.push(kvp.value.value);
    const day = iso(this.time);
    if (day === this.lastDay || !this.withDownloads) return;
    this.lastDay = day;
    // never cached: a plain download each day
    const raw = JSON.parse(this.download(`${BASE}/quote/SPY/${day}`) || '{"served":0}') as { served: number };
    this.raw.push(raw.served);
    // cached: the same two URLs asked again within the day read from the store
    for (let i = 0; i < 3; i++) {
      const spy = this.cache.getJson<{ price: number; served: number }>(`${BASE}/quote/SPY/${day}`);
      const ibm = this.cache.getJson<{ price: number; served: number }>(`${BASE}/quote/IBM/${day}`);
      if (i === 0) this.quotes.push(`${day}:${spy?.price}/${spy?.served}:${ibm?.price}/${ibm?.served}`);
    }
    this.cache.get(`${BASE}/quote/SPY/2013-10-14`); // a row the API does not have yet: an empty answer, asked again each day
  }

  onEndOfAlgorithm(): void {
    if (!this.withDownloads) { this.debug('end without downloads'); return; }
    const headers = new Map([['Authorization', 'Bearer k'], ['X-Api-Key', 'demo']]) as unknown as Iterable<KeyValuePair<string, string>>;
    const secure = this.download(`${BASE}/secure`, headers);
    const unauthorized = this.download(`${BASE}/secure`);
    const failed = this.download(`${BASE}/fail`);
    this.debug(`latest values=${this.latest.join(',')}`);
    this.debug(`daily values=${this.daily.join(',')}`);
    this.debug(`rest values=${this.rest.join(',')}`);
    this.debug(`raw served=${this.raw.join(',')}`);
    this.debug(`quotes ${this.quotes.join(' ')}`);
    this.debug(`cache requests=${this.cache.requests} hits=${this.cache.hits} empty=${this.cache.empty} expired=${this.cache.expired} keys=${this.cache.keys().length}`);
    this.debug(`secure ok=${JSON.parse(secure || '{}').ok} apiKey=${JSON.parse(secure || '{}').apiKey} unauthorized=${unauthorized === ''} failed=${failed === ''}`);
  }
}
