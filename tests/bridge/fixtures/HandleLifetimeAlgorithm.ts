// Every onData touches several managed objects through the bridge (the slice, its bars, one bar, the portfolio holding);
// the test checks that the handles of the proxies dropped at the end of onData are released between engine steps while
// the proxies the strategy keeps (first bar, symbol) stay valid until the end.
export class HandleLifetimeAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private firstBar: TradeBar | null = null;
  private slices = 0;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice) {
    this.slices++;
    if (!data.bars.containsKey(this.spy)) return;
    const bar = data.bars.get(this.spy);
    if (this.firstBar === null) this.firstBar = bar;
    const holding = this.portfolio.get(this.spy);
    if (!holding.invested && bar.close > 0) this.setHoldings(this.spy, 0.5);
  }

  onEndOfAlgorithm() {
    // the retained proxy from the first slice is still usable after thousands of steps
    this.debug(`slices=${this.slices} first=${this.firstBar?.endTime.toISOString()} close=${this.firstBar?.close}`);
  }
}
