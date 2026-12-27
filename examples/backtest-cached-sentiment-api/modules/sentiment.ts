// A custom data type over a paid REST API, with a disk cache. The API answers one date per request and bills every
// request, so each date lives in its own small CSV in the object store (<workspace>/storage/sentiment/<TICKER>/<date>.csv,
// kept between runs):
//   - getSource() asks SentimentFeed for the date: a file already there costs nothing, a missing one is one request through
//     algorithm.download() and then a file; a date the API has not formed yet (404) gives a null source, which LEAN treats
//     as "no data this time" (skipped in a backtest, asked again at the next refresh in live mode);
//   - one file per date rather than one growing CSV: in live mode LEAN reads an ObjectStore source like a REST answer and
//     stops at the first row it has already delivered, so a file that starts with old rows would never reach the new ones;
//   - in live mode LEAN calls getSource() at every refresh of the subscription (its resolution, hourly here) for the
//     current date, so the day's row arrives within an hour of the API publishing it, and never twice.
// The same class and the same files serve the backtest and the live deployment.

export class SentimentScore extends JsData {
  [column: string]: any;

  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    const feed = SentimentFeed.current;
    if (!feed) throw new Error('SentimentFeed.attach(algorithm, settings) must run in initialize() before addData(SentimentScore, ...)');
    const ticker = config.symbol.hasUnderlying ? config.symbol.underlying.value : config.symbol.value;
    const key = feed.ensure(ticker, date);
    return key === null ? null! : new SubscriptionDataSource(key, SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('date')) return null!;
    const [day, zscore, fetchedAt] = line.split(',');
    const point = new SentimentScore();
    point.symbol = config.symbol;
    point.time = new Date(`${day}T00:00:00Z`);
    point.endTime = new Date(point.time.getTime() + 86_400_000);
    point.value = Number(zscore);
    point.zscore = Number(zscore);
    point.fetchedAt = fetchedAt;
    return point;
  }

  dataTimeZone(): any { return TimeZones.Utc; }
  requiresMapping(): boolean { return false; }
  isSparseData(): boolean { return true; }
  defaultResolution(): Resolution { return Resolution.Daily; }
  supportedResolutions(): any { return [Resolution.Hour, Resolution.Daily]; }
}

export interface SentimentFeedSettings {
  /** base URL of the API, e.g. http://127.0.0.1:8787 */
  baseUrl: string;
  /** sent as X-Api-Key */
  apiKey: string;
}

/** The cache manager: one object store file per ticker and date, and the requests to the API */
export class SentimentFeed {
  static current: SentimentFeed | null = null;
  static key(ticker: string, iso: string): string { return `sentiment/${ticker.toUpperCase()}/${iso}.csv`; }

  public requests = 0;
  public hits = 0;
  public notYet: string[] = [];
  private readonly known = new Set<string>();

  private constructor(private readonly algorithm: QCAlgorithm, private readonly settings: SentimentFeedSettings) {}

  static attach(algorithm: QCAlgorithm, settings: SentimentFeedSettings): SentimentFeed {
    SentimentFeed.current = new SentimentFeed(algorithm, settings);
    return SentimentFeed.current;
  }

  /** the object store key of the date's file, fetching it from the API if needed; null when the API has no row yet */
  ensure(ticker: string, date: Date): string | null {
    const iso = date.toISOString().slice(0, 10);
    const key = SentimentFeed.key(ticker, iso);
    if (this.known.has(key) || this.algorithm.objectStore.containsKey(key)) { this.known.add(key); this.hits++; return key; }
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) return null; // no sentiment on weekends: not a request
    const row = this.fetch(ticker, iso);
    if (row === null) { this.notYet.push(iso); return null; }
    this.algorithm.objectStore.save(key, `date,zscore,fetchedAt\n${row}\n`);
    this.known.add(key);
    this.algorithm.log(`sentiment cache: ${iso} fetched for ${ticker}`);
    return key;
  }

  /** one billed request; null when the API has no row for the date yet */
  private fetch(ticker: string, iso: string): string | null {
    this.requests++;
    const headers = new Map([['X-Api-Key', this.settings.apiKey]]);
    const body = this.algorithm.download(`${this.settings.baseUrl}/sentiment/${ticker}/${iso}`, headers as any);
    if (!body) return null; // download() returns an empty string on HTTP errors (404: not formed yet) and logs the status
    const parsed = JSON.parse(body) as { zscore: number };
    return `${iso},${parsed.zscore},${new Date().toISOString()}`;
  }
}
