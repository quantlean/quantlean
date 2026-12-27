// Corporate actions the way a user meets them: AAPL's 7:1 split of 2014-06-09 and the dividend of 2014-05-08 on daily bars,
// in Raw mode (holdings quantity and price adjust on the split day, the dividend lands as cash) and in Adjusted mode
// (nothing happens to holdings, the bars are already adjusted), the split and dividend objects in the slice, the callbacks,
// the factor file through the security, history across the split in both modes.
export class CorporateActionsWorkbench extends QCAlgorithm {
  private aapl!: QCSymbol;
  private mode = 'raw';
  private events: string[] = [];
  private bought = false;
  private beforeSplit?: string;

  initialize(): void {
    this.setStartDate(2014, 5, 1);
    this.setEndDate(2014, 6, 13);
    this.setCash(1_000_000);
    this.mode = this.getParameter('mode', 'raw');
    const normalization = this.mode === 'raw' ? DataNormalizationMode.Raw : this.mode === 'split' ? DataNormalizationMode.SplitAdjusted : this.mode === 'total' ? DataNormalizationMode.TotalReturn : DataNormalizationMode.Adjusted;
    this.aapl = this.addEquity('AAPL', Resolution.Daily, Market.USA, true, 1, false, normalization).symbol;
    const config = this.subscriptionManager.subscriptions.toArray().find((s) => s.symbol.equals(this.aapl))!;
    this.debug(`mode ${this.mode} normalization=${DataNormalizationMode[config.dataNormalizationMode]} sumOfDividends=${config.sumOfDividends}`);
  }

  onData(data: Slice): void {
    if (data.splits.containsKey(this.aapl)) {
      const s = data.splits.get(this.aapl);
      const h = this.portfolio.get(this.aapl);
      this.events.push(`split ${this.time.toISOString().slice(0, 10)} ${SplitType[s.type]} factor=${s.splitFactor} ref=${s.referencePrice} qty=${h.quantity} avg=${h.averagePrice.toFixed(2)} price=${this.securities.get(this.aapl).price}`);
    }
    if (data.dividends.containsKey(this.aapl)) {
      const d = data.dividends.get(this.aapl);
      this.events.push(`dividend ${this.time.toISOString().slice(0, 10)} ${d.distribution} ref=${d.referencePrice} cash=${this.portfolio.cash.toFixed(2)}`);
    }
    if (!data.bars.containsKey(this.aapl)) return;
    const bar = data.bars.get(this.aapl);
    if (!this.bought) {
      this.bought = true;
      this.marketOrder(this.aapl, 100);
      this.events.push(`bought ${this.time.toISOString().slice(0, 10)} at ${bar.close}`);
    }
    if (this.time.toISOString().slice(0, 10) === '2014-06-06') { // the daily bar of the last day before the split (daily bars end at the close)
      const h = this.portfolio.get(this.aapl);
      this.beforeSplit = `qty=${h.quantity} avg=${h.averagePrice.toFixed(2)} value=${h.holdingsValue.toFixed(0)} close=${bar.close}`;
    }
  }

  onSplits(splits: Splits): void { this.events.push(`onSplits ${[...splits.values].map((s) => `${SplitType[s.type]}`).join(',')}`); }
  onDividends(dividends: Dividends): void { this.events.push(`onDividends ${dividends.count}`); }

  onEndOfAlgorithm(): void {
    const h = this.portfolio.get(this.aapl);
    const bars = this.history(this.aapl, new Date(Date.UTC(2014, 5, 5)), new Date(Date.UTC(2014, 5, 11)), Resolution.Daily).toArray();
    const raw = this.history(this.aapl, new Date(Date.UTC(2014, 5, 5)), new Date(Date.UTC(2014, 5, 11)), Resolution.Daily, undefined, undefined, undefined, DataNormalizationMode.Raw).toArray();
    this.debug(`events ${this.events.join(' | ')}`);
    this.debug(`beforeSplit ${this.beforeSplit}`);
    this.debug(`history ${bars.map((b) => `${b.endTime.toISOString().slice(5, 10)}:${b.close.toFixed(2)}`).join(',')} raw ${raw.map((b) => `${b.endTime.toISOString().slice(5, 10)}:${b.close.toFixed(2)}`).join(',')}`);
    this.debug(`end qty=${h.quantity} avg=${h.averagePrice.toFixed(2)} value=${h.holdingsValue.toFixed(0)} price=${this.securities.get(this.aapl).price} cash=${this.portfolio.cash.toFixed(2)} profit=${h.netProfit.toFixed(0)}`);
  }
}
