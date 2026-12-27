// A 7:1 split through a position: raw prices, the split warning and the split itself, the holding's quantity and average
// price after it, history in raw and adjusted modes across the split date. AAPL, 2014-06-05 .. 2014-06-09.
export class SplitWorkbench extends QCAlgorithm {
  private aapl!: QCSymbol;
  private splits: string[] = [];
  private dividends: string[] = [];
  private bought = false;
  private closes: string[] = [];

  initialize(): void {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 9);
    this.setCash(100000);
    this.aapl = this.addEquity('AAPL', Resolution.Minute, Market.USA, true, 1, false, DataNormalizationMode.Raw).symbol;
    this.debug(`normalization=${DataNormalizationMode[this.securities.get(this.aapl).dataNormalizationMode]} priceFactor=${this.securities.get(this.aapl).priceScaledData ?? 'n/a'}`);
  }

  onData(data: Slice): void {
    if (data.splits.containsKey(this.aapl)) {
      const split = data.splits.get(this.aapl);
      const h = this.portfolio.get(this.aapl);
      this.splits.push(`${this.time.toISOString().slice(0, 10)} ${SplitType[split.type]} factor=${split.splitFactor} ref=${split.referencePrice} qty=${h.quantity} avg=${h.averagePrice.toFixed(2)}`);
    }
    if (data.dividends.containsKey(this.aapl)) this.dividends.push(`${this.time.toISOString().slice(0, 10)} ${data.dividends.get(this.aapl).distribution}`);
    if (!data.bars.containsKey(this.aapl)) return; // the midnight slice carries the split warning and no bar
    const bar = data.bars.get(this.aapl);
    if (this.time.getUTCHours() === 16 && this.time.getUTCMinutes() === 0) this.closes.push(`${this.time.toISOString().slice(0, 10)}=${bar.close}`);
    if (!this.bought && this.time.getUTCDate() === 5 && this.time.getUTCHours() >= 10) {
      this.bought = true;
      this.marketOrder(this.aapl, 70);
      const raw = this.history(this.aapl, 2, Resolution.Daily).toArray();
      const adjusted = this.history(this.aapl, 2, Resolution.Daily, null, null, null, DataNormalizationMode.Adjusted).toArray();
      this.debug(`history raw=${raw.map((b) => b.close.toFixed(2)).join(',')} adjusted=${adjusted.map((b) => b.close.toFixed(2)).join(',')}`);
    }
  }

  onSplits(splits: Splits): void {
    for (const kvp of splits) this.splits.push(`onSplits ${SplitType[kvp.value.type]} ${kvp.value.splitFactor}`);
  }

  onDividends(dividends: Dividends): void {
    for (const kvp of dividends) this.dividends.push(`onDividends ${kvp.value.distribution}`);
  }

  onEndOfAlgorithm(): void {
    const h = this.portfolio.get(this.aapl);
    this.debug(`end splits=${this.splits.join(' | ')} dividends=${this.dividends.join(' | ') || 'none'} closes=${this.closes.join(' ')} qty=${h.quantity} avg=${h.averagePrice.toFixed(2)} value=${h.holdingsValue.toFixed(0)} orders=${this.transactions.ordersCount}`);
  }
}
