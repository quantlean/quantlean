// Storage and housekeeping: parameters with defaults, the object store (text, bytes, JSON, keys, delete, persistence to
// the output folder), logging at every level, runtime statistics, custom charts of several series types, benchmark by
// symbol, settings, and an early quit(). Logs what the test checks.
export class StorageWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;
  private readonly period = this.getParameter('period', 10);
  private readonly label = this.getParameter('label', 'default-label');
  private readonly missing = this.getParameter('missing');
  private quitAt = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.setBenchmark(this.spy);
    this.settings.liquidateEnabled = true;
    this.settings.maxAbsolutePortfolioTargetPercentage = 2;
    this.settings.dataSubscriptionLimit = 50;
    this.debug(`parameters period=${this.period} (${typeof this.period}) label=${this.label} missing=${this.missing === null ? 'null' : `'${this.missing}'`} all=${JSON.stringify(Object.fromEntries([...this.getParameters()].map((kvp) => [kvp.key, kvp.value])))}`);

    // object store: text, bytes, JSON round trip, keys, delete
    this.objectStore.save('notes/hello.txt', 'hello from initialize');
    this.objectStore.saveBytes('bin/bytes.dat', new Uint8Array([1, 2, 3, 250, 251, 252]));
    this.objectStore.saveJson('state/params.json', { period: this.period, label: this.label, nested: { ok: true } });
    const text = this.objectStore.read('notes/hello.txt');
    const bytes = this.objectStore.readBytes('bin/bytes.dat');
    const json = JSON.parse(this.objectStore.read('state/params.json')) as { period: number; label: string; nested: { ok: boolean } }; // readJson<T> wants a managed type: plain JSON goes through read()
    const keys = [...this.objectStore.keys].sort();
    this.debug(`objectStore text='${text}' bytes=${Array.from(bytes).join(',')} json=${JSON.stringify(json)} keys=${keys.join('|')} contains=${this.objectStore.containsKey('notes/hello.txt')} missing=${this.objectStore.containsKey('nope')}`);
    this.objectStore.delete('bin/bytes.dat');
    this.debug(`objectStore after delete keys=${[...this.objectStore.keys].sort().join('|')} path=${this.objectStore.getFilePath('notes/hello.txt').replace(/\\\\/g, '/').split('/').slice(-3).join('/')}`);

    const chart = new Chart('Storage');
    chart.addSeries(new Series('Equity', SeriesType.Line, '$'));
    chart.addSeries(new Series('Volume', SeriesType.Bar, ''));
    const trades = new Series('Trades', SeriesType.Scatter, '$');
    trades.scatterMarkerSymbol = ScatterMarkerSymbol.Triangle;
    chart.addSeries(trades);
    this.addChart(chart);
    this.log('log line from initialize');
    this.error('error line from initialize');
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    this.bars++;
    this.plot('Storage', 'Equity', this.portfolio.totalPortfolioValue);
    this.plot('Storage', 'Volume', bar.volume);
    this.setRuntimeStatistic('bars', String(this.bars));
    this.setRuntimeStatistic('label', this.label);
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 0.5);
      this.plot('Storage', 'Trades', bar.close);
    }
    if (this.bars === 12) {
      this.objectStore.save('notes/progress.txt', `bars=${this.bars} at ${this.time.toISOString()}`);
      this.quitAt = this.bars;
      this.quit(`stopping after ${this.bars} bars`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end bars=${this.bars} quitAt=${this.quitAt} invested=${this.portfolio.invested} progress='${this.objectStore.read('notes/progress.txt')}' keys=${[...this.objectStore.keys].sort().join('|')} benchmark=${this.benchmark.constructor.name}`);
  }
}
