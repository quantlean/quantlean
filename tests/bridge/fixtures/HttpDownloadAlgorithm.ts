// Synchronous HTTP from an algorithm: QCAlgorithm.download goes through the download provider of the Node host (sync-http.mjs).
// The test publishes the url of its echo server in the environment.

export class HttpDownloadAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Daily);
    const base = process.env.QC_TEST_HTTP_BASE;
    const csv = this.download(`${base}/csv`);
    this.log(`downloaded ${csv.length} chars, first line '${csv.split('\n')[0]}'`);
    const headers = new Map([['Authorization', 'Bearer token-1']]); // a Map stands in for IEnumerable<KeyValuePair<string, string>> at run time
    const echoed = JSON.parse(this.download(`${base}/echo`, headers as any));
    this.log(`echo auth ${echoed.auth} method ${echoed.method}`);
    const missing = this.download(`${base}/status/404`);
    this.log(`missing length ${missing.length}`);
    // as LEAN's Api.Download: a password alone still goes as basic auth, a request without a user agent carries LEAN's
    const passwordOnly = JSON.parse(this.download(`${base}/echo`, null as any, '', 'secret'));
    this.log(`password only auth ${passwordOnly.auth} ua ${passwordOnly.ua}`);
    const ownAgent = JSON.parse(this.download(`${base}/echo`, new Map([['user-agent', 'my-bot/1.0']]) as any));
    this.log(`own agent ua ${ownAgent.ua} auth ${ownAgent.auth}`);
  }

  onData(slice: Slice): void {}
}
