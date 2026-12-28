// The edges of download(): a redirect, a gzip-compressed answer, unicode in the body, an empty 204 answer, a binary body
// read as a string, a URL with a space and a query, a header with unicode, a request to a port nobody listens on.
const BASE = process.env.QC_TEST_API_BASE ?? 'http://127.0.0.1:1';

export class HttpEdgesWorkbench extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.addEquity('SPY', Resolution.Daily);
    const attempt = (label: string, fn: () => string) => { try { const v = fn(); this.debug(`${label}: ok len=${v.length} ${JSON.stringify(v.slice(0, 60))}`); } catch (e) { this.debug(`${label}: error ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); } };
    attempt('redirect', () => this.download(`${BASE}/redirect`));
    attempt('gzip', () => this.download(`${BASE}/gzip`));
    attempt('unicode', () => this.download(`${BASE}/unicode`));
    attempt('empty204', () => this.download(`${BASE}/empty`));
    attempt('binary', () => this.download(`${BASE}/binary`));
    attempt('space', () => this.download(`${BASE}/quote/SPY/2013-10-07?note=a b&x=1`));
    attempt('encoded', () => this.download(`${BASE}/quote/SPY/2013-10-07?note=${encodeURIComponent('a b/ü')}`));
    attempt('unicodeHeader', () => this.download(`${BASE}/secure`, new Map([['Authorization', 'Bearer k'], ['X-Note', 'caf\u00e9']]) as unknown as Iterable<KeyValuePair<string, string>>));
    if (this.getParameter('slow', 'no') === 'yes') attempt('slow', () => this.download(`${BASE}/slow`)); // answers after two seconds; the test sets http-timeout-ms to 500
    attempt('closedPort', () => this.download('http://127.0.0.1:9/nothing'));
    attempt('badUrl', () => this.download('not a url'));
  }
}
