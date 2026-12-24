// The object store (storage/ of the workspace) persists data across runs: cache a slow computation, keep model weights, read
// settings prepared outside the strategy. The CLI reads and writes the same keys (quantlean object-store ...).
export class ObjectStoreUsage extends QCAlgorithm {
  private spy!: QCSymbol;
  private threshold = 0;
  private runs = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    // a setting written with `quantlean object-store set settings/threshold.json threshold.json`
    if (this.objectStore.containsKey('settings/threshold.json')) {
      const settings = JSON.parse(this.objectStore.read('settings/threshold.json'));
      this.threshold = Number(settings.threshold);
      this.debug(`threshold from the object store: ${this.threshold}`);
    } else {
      this.threshold = 0.002;
      this.debug('no settings in the object store, using the default threshold');
    }
    // a counter persisted across backtests
    this.runs = this.objectStore.containsKey('state/runs.txt') ? Number(this.objectStore.read('state/runs.txt')) : 0;
    this.runs++;
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    const move = (bar.close - bar.open) / bar.open;
    if (!this.portfolio.invested && move > this.threshold) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && move < -this.threshold) this.liquidate(this.spy);
  }

  onEndOfAlgorithm(): void {
    this.objectStore.save('state/runs.txt', String(this.runs));
    this.objectStore.save('results/last-run.json', JSON.stringify({ run: this.runs, equity: this.portfolio.totalPortfolioValue, orders: this.transactions.ordersCount, threshold: this.threshold }));
    this.debug(`run #${this.runs} saved to the object store`);
  }
}
