// A cache in front of a REST API for a strategy: every answer is kept in the object store under the URL, with the algorithm's
// UTC time of the request, and served again until it is older than the time-to-live (never, with ttl null). The clock is the
// algorithm's, so a backtest asks each URL once and a later backtest over the same dates asks nothing; in live trading the
// algorithm's time is the wall clock and the ttl is a real age. download() returns '' on an HTTP error and logs the status:
// an empty answer is not cached (the API may have the row later), and is reported as a miss that stays a miss.
export interface CachedHttpOptions {
  /** how long an answer stays fresh in algorithm time; null keeps it for good, TimeSpan.Zero caches nothing */
  ttl?: TimeSpan | null;
  /** request headers sent with every request (an API key) */
  headers?: Record<string, string>;
  /** object store folder for the entries */
  prefix?: string;
}

interface Entry { fetchedAt: string; body: string }

export class CachedHttp {
  public requests = 0;
  public hits = 0;
  public empty = 0;
  public expired = 0;
  /** entries of the store that did not parse: another writer was mid-way; read as misses */
  public torn = 0;
  private readonly ttlMs: number | null;
  private readonly headers: Map<string, string>;
  private readonly prefix: string;
  private readonly memory = new Map<string, Entry>();
  private readonly algorithm: QCAlgorithm;

  constructor(algorithm: QCAlgorithm, options: CachedHttpOptions = {}) {
    this.algorithm = algorithm;
    this.ttlMs = options.ttl === undefined ? 24 * 3600 * 1000 : options.ttl === null ? null : options.ttl.totalMilliseconds;
    this.headers = new Map(Object.entries(options.headers ?? {}));
    this.prefix = options.prefix ?? 'http-cache';
  }

  /** the object store key of a URL: the URL with every character outside [A-Za-z0-9._-] replaced */
  key(url: string): string { return `${this.prefix}/${url.replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9._-]/g, '_')}.json`; }

  /** the body for the URL, from the cache when fresh, else from the API; '' when the API answered with an error */
  get(url: string): string {
    const key = this.key(url);
    const now = this.algorithm.utcTime.getTime();
    let entry = this.memory.get(key) ?? null;
    if (!entry && this.algorithm.objectStore.containsKey(key)) {
      // a torn entry (another backtest of an optimization writing the same key at this moment) reads as a miss
      try { entry = JSON.parse(this.algorithm.objectStore.read(key)) as Entry; } catch { entry = null; this.torn++; }
      if (entry && typeof entry.body === 'string' && typeof entry.fetchedAt === 'string') this.memory.set(key, entry); else entry = null;
    }
    if (entry) {
      const age = now - new Date(entry.fetchedAt).getTime();
      if (this.ttlMs === null || (this.ttlMs > 0 && age <= this.ttlMs)) { this.hits++; return entry.body; }
      this.expired++;
    }
    this.requests++;
    const body = this.headers.size ? this.algorithm.download(url, this.headers as unknown as Iterable<KeyValuePair<string, string>>) : this.algorithm.download(url);
    if (!body) { this.empty++; return ''; }
    const fresh: Entry = { fetchedAt: new Date(now).toISOString(), body };
    this.memory.set(key, fresh);
    this.algorithm.objectStore.save(key, JSON.stringify(fresh));
    return body;
  }

  /** the parsed JSON body, or null for an empty answer */
  getJson<T>(url: string): T | null { const body = this.get(url); return body ? (JSON.parse(body) as T) : null; }

  /** forgets a URL, in memory and in the store */
  invalidate(url: string): void { const key = this.key(url); this.memory.delete(key); if (this.algorithm.objectStore.containsKey(key)) this.algorithm.objectStore.delete(key); }

  /** the entries kept in the store under the prefix */
  keys(): string[] { return [...this.algorithm.objectStore.keys].filter((k) => k.startsWith(`${this.prefix}/`)); }
}
