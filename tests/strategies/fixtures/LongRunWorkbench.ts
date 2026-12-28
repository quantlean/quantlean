// A long daily run: twenty years of SPY, AAPL and IBM daily bars (about 15000 slices) with indicators, a weekly
// rebalance, charts and a rolling window per symbol. What the test reads is the time it takes and the handles left: the
// step boundaries (slices, handles, days) keep the proxies of a day from piling up.
export class LongRunWorkbench extends QCAlgorithm {
  private symbols: QCSymbol[] = [];
  private fast = new Map<string, ExponentialMovingAverage>();
  private slow = new Map<string, ExponentialMovingAverage>();
  private windows = new Map<string, RollingWindow<TradeBar>>();
  private slices = 0;
  private rebalances = 0;

  initialize(): void {
    this.setStartDate(2000, 1, 1);
    this.setEndDate(2020, 12, 31);
    this.setCash(1_000_000);
    for (const ticker of ['SPY', 'AAPL', 'IBM']) {
      const symbol = this.addEquity(ticker, Resolution.Daily).symbol;
      this.symbols.push(symbol);
      this.fast.set(ticker, this.ema(symbol, 20, Resolution.Daily));
      this.slow.set(ticker, this.ema(symbol, 100, Resolution.Daily));
      this.windows.set(ticker, new RollingWindow<TradeBar>(30));
    }
    this.setWarmUp(100, Resolution.Daily);
    this.schedule.on(this.dateRules.weekStart(this.symbols[0]), this.timeRules.afterMarketOpen(this.symbols[0], 30), () => this.rebalance());
  }

  onData(data: Slice): void {
    this.slices++;
    for (const symbol of this.symbols) {
      if (data.bars.containsKey(symbol)) this.windows.get(symbol.value)!.add(data.bars.get(symbol));
    }
    if (this.slices % 250 === 0) this.plot('Equity by year', 'value', this.portfolio.totalPortfolioValue);
  }

  private rebalance(): void {
    if (this.isWarmingUp) return;
    this.rebalances++;
    const longs = this.symbols.filter((s) => this.fast.get(s.value)!.current.value > this.slow.get(s.value)!.current.value);
    for (const symbol of this.symbols) {
      if (longs.includes(symbol)) this.setHoldings(symbol, 0.9 / longs.length);
      else if (this.portfolio.get(symbol).invested) this.liquidate(symbol);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`end slices=${this.slices} rebalances=${this.rebalances} orders=${this.transactions.ordersCount} equity=${this.portfolio.totalPortfolioValue.toFixed(0)} window=${this.windows.get('SPY')!.count} warmedUp=${!this.isWarmingUp}`);
  }
}
