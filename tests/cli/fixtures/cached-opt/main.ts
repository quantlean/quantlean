// Forty cached API reads a day under the optimizer: every backtest of the grid asks the same keys, so the parallel ones
// fetch and the later ones read the shared object store. The parameter moves the moving average only.
import { CachedHttp } from './modules/http-cache';
const BASE = process.env.QC_TEST_API_BASE ?? 'http://127.0.0.1:1';
export class CachedOpt extends QCAlgorithm {
  private spy!: QCSymbol;
  private cache!: CachedHttp;
  private avg!: SimpleMovingAverage;
  private lastDay = '';
  private reads = 0;
  private bad = 0;
  initialize(): void {
    this.setStartDate(2013, 10, 7); this.setEndDate(2013, 10, 11); this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.avg = this.sma(this.spy, parseInt(this.getParameter('period') ?? '10'));
    this.cache = new CachedHttp(this, { ttl: null, headers: { 'X-Api-Key': 'demo' } });
  }
  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const day = this.time.toISOString().slice(0, 10);
    if (day !== this.lastDay) {
      this.lastDay = day;
      // forty cached reads a day, the same keys in every backtest of the optimization
      for (let i = 0; i < 20; i++) {
        for (const t of ['SPY', 'IBM']) {
          try {
            const q = this.cache.getJson<{ price: number }>(`${BASE}/quote/${t}/${day}?slot=${i}`);
            this.reads++;
            if (!q || typeof q.price !== 'number') this.bad++;
          } catch (e) { this.bad++; this.error(`cache read failed: ${String((e as Error).message).slice(0, 160)}`); }
        }
      }
    }
    if (!this.avg.isReady) return;
    const price = data.bars.get(this.spy).close;
    if (price > this.avg.current.value && !this.portfolio.invested) this.setHoldings(this.spy, 1);
    else if (price < this.avg.current.value && this.portfolio.invested) this.liquidate();
  }
  onEndOfAlgorithm(): void { this.debug(`end reads=${this.reads} bad=${this.bad} requests=${this.cache.requests} hits=${this.cache.hits} keys=${this.cache.keys().length}`); }
}
