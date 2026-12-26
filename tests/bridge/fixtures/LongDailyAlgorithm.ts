// Not a regression port: sixteen years of daily bars for five equities with indicators, a consolidator, scheduled
// rebalancing and trades; the run must complete, the handle count stay bounded and the retained state stay valid
export class LongDailyAlgorithm extends QCAlgorithm {
  private symbols: QCSymbol[] = [];
  private fast = new Map<string, SimpleMovingAverage>();
  private slow = new Map<string, SimpleMovingAverage>();
  private weekly = 0;
  private rebalances = 0;
  private slices = 0;
  private firstBar: TradeBar | null = null;

  initialize(): void {
    this.setStartDate(1998, 1, 2);
    this.setEndDate(2014, 1, 1);
    this.setCash(1000000);
    for (const ticker of ['SPY', 'AAPL', 'IBM', 'BAC', 'QQQ']) {
      const symbol = this.addEquity(ticker, Resolution.Daily).symbol;
      this.symbols.push(symbol);
      this.fast.set(ticker, this.sma(symbol, 20, Resolution.Daily));
      this.slow.set(ticker, this.sma(symbol, 100, Resolution.Daily));
    }
    this.consolidate(this.symbols[0], CalendarType.Weekly, (bar: TradeBar) => { this.weekly++; });
    this.schedule.on(this.dateRules.monthStart(this.symbols[0]), this.timeRules.afterMarketOpen(this.symbols[0], 30), () => this.rebalance());
    this.setWarmUp(100, Resolution.Daily);
  }

  onData(data: Slice): void {
    this.slices++;
    if (this.isWarmingUp) return;
    for (const symbol of this.symbols) {
      if (!data.bars.containsKey(symbol)) continue;
      const bar = data.bars.get(symbol);
      if (this.firstBar === null) this.firstBar = bar;
      const fast = this.fast.get(symbol.value)!;
      const slow = this.slow.get(symbol.value)!;
      if (!fast.isReady || !slow.isReady) continue;
      const holding = this.portfolio.get(symbol);
      if (fast.current.value > slow.current.value && !holding.invested) this.setHoldings(symbol, 0.15);
      else if (fast.current.value < slow.current.value && holding.invested) this.liquidate(symbol);
    }
  }

  private rebalance(): void {
    this.rebalances++;
    for (const symbol of this.symbols) {
      if (this.portfolio.get(symbol).invested) this.setHoldings(symbol, 0.15);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`slices=${this.slices} weekly=${this.weekly} rebalances=${this.rebalances} first=${this.firstBar?.endTime.toISOString()} orders=${this.transactions.ordersCount}`);
  }
}
