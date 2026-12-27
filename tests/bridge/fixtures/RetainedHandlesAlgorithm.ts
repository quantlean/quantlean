// Not a regression port: keeps every bar it sees ('retain' = all) or only the last N ('retain' = window); the live handle
// count at the end must follow what the strategy holds, not what it ever touched
export class RetainedHandlesAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars: TradeBar[] = [];
  private seen = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    this.seen++;
    this.bars.push(bar);
    if (this.getParameter('retain', 'all') === 'window' && this.bars.length > 50) this.bars.shift();
  }

  onEndOfAlgorithm(): void {
    // the retained proxies are all still usable
    let total = 0;
    for (const bar of this.bars) total += bar.volume;
    this.debug(`seen=${this.seen} retained=${this.bars.length} volume=${total}`);
  }
}
