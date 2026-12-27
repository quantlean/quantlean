// TypeScript port of the fuzz probe (FuzzProbeAlgorithm.cs): the same parameters, the same counters, so a native run,
// a wasm C# run and this port can be compared statistic by statistic on the same generated data.

export class FuzzProbeAlgorithm extends QCAlgorithm {
  private symbols: QCSymbol[] = [];
  private fast = new Map<string, SimpleMovingAverage>();
  private slow = new Map<string, SimpleMovingAverage>();
  private scheduledUtcHours = new Set<number>();
  private bars = 0; private consolidated = 0; private splits = 0; private dividends = 0; private symbolChanges = 0;
  private delistings = 0; private scheduled = 0; private historyBars = 0; private warmupBars = 0;
  private resolution!: Resolution;

  private static parseDate(text: string): Date {
    return new Date(Date.UTC(Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8))));
  }

  initialize(): void {
    this.setStartDate(FuzzProbeAlgorithm.parseDate(this.getParameter('fuzz-start')));
    this.setEndDate(FuzzProbeAlgorithm.parseDate(this.getParameter('fuzz-end')));
    this.setCash(100000);
    this.resolution = (Resolution as any)[this.getParameter('fuzz-resolution')] as Resolution;
    const securityType = (SecurityType as any)[this.getParameter('fuzz-security-type')] as SecurityType;
    const market = this.getParameter('fuzz-market');
    for (const ticker of this.getParameter('fuzz-tickers').split(',')) {
      let security: Security;
      switch (securityType) {
        case SecurityType.Equity: security = this.addEquity(ticker, this.resolution, market); break;
        case SecurityType.Forex: security = this.addForex(ticker, this.resolution, market); break;
        case SecurityType.Crypto: security = this.addCrypto(ticker, this.resolution, market); break;
        default: throw new Error(`unsupported security type ${securityType}`);
      }
      const symbol = security.symbol;
      this.symbols.push(symbol);
      this.fast.set(symbol.toString(), this.sma(symbol, 5, this.resolution));
      this.slow.set(symbol.toString(), this.sma(symbol, 20, this.resolution));
      // a consolidator one step coarser than the subscription; the handler type follows the subscription's data
      // a JS function carries no parameter type: for a symbol with trade and quote subscriptions (crypto) the bridge binds
      // the first subscription's bar type, so the quote intent of the C# `Action<QuoteBar>` is stated as the tick type
      const handler = securityType === SecurityType.Equity ? (bar: TradeBar) => { this.consolidated++; } : (bar: QuoteBar) => { this.consolidated++; };
      const tickType = securityType === SecurityType.Equity ? TickType.Trade : TickType.Quote;
      if (this.resolution === Resolution.Daily) {
        this.consolidate(symbol, Calendar.Weekly, tickType, handler as any);
      } else {
        const period = this.resolution === Resolution.Minute ? TimeSpan.fromHours(1) : TimeSpan.fromDays(1);
        this.consolidate(symbol, period, tickType, handler as any);
      }
    }
    this.setWarmUp(20, this.resolution);
    // the default benchmark is SPY, which the generated data folder does not have
    this.setBenchmark(this.symbols[0]);
    // a crypto market is always open, so there the rule is a wall clock time of the exchange
    const timeRule = securityType === SecurityType.Crypto ? this.timeRules.at(9, 30) : this.timeRules.afterMarketOpen(this.symbols[0], 30);
    // 30 minutes after the open of the first symbol's exchange: its UTC hour changes with daylight saving time
    this.schedule.on(this.dateRules.everyDay(this.symbols[0]), timeRule, () => {
      this.scheduled++;
      this.scheduledUtcHours.add(this.utcTime.getUTCHours());
    });
    for (const slice of this.history(this.symbols, 10, this.resolution)) this.historyBars += slice.bars.count + slice.quoteBars.count;
  }

  onData(slice: Slice): void {
    const bars = slice.bars.count + slice.quoteBars.count;
    if (this.isWarmingUp) { this.warmupBars += bars; return; }
    this.bars += bars;
    this.splits += slice.splits.count;
    this.dividends += slice.dividends.count;
    this.symbolChanges += slice.symbolChangedEvents.count;
    this.delistings += slice.delistings.count;
    for (const symbol of this.symbols) {
      const fast = this.fast.get(symbol.toString())!; const slow = this.slow.get(symbol.toString())!;
      if (!slow.isReady || !slice.containsKey(symbol) || !this.securities.get(symbol).hasData) continue;
      const invested = this.portfolio.get(symbol).invested;
      if (fast.current.value > slow.current.value && !invested) this.setHoldings(symbol, 0.9 / this.symbols.length);
      else if (fast.current.value < slow.current.value && invested) this.liquidate(symbol);
    }
  }

  onEndOfAlgorithm(): void {
    this.setRuntimeStatistic('fuzz-bars', String(this.bars));
    this.setRuntimeStatistic('fuzz-warmup-bars', String(this.warmupBars));
    this.setRuntimeStatistic('fuzz-consolidated', String(this.consolidated));
    this.setRuntimeStatistic('fuzz-splits', String(this.splits));
    this.setRuntimeStatistic('fuzz-dividends', String(this.dividends));
    this.setRuntimeStatistic('fuzz-symbol-changes', String(this.symbolChanges));
    this.setRuntimeStatistic('fuzz-delistings', String(this.delistings));
    this.setRuntimeStatistic('fuzz-scheduled', String(this.scheduled));
    this.setRuntimeStatistic('fuzz-scheduled-utc-hours', [...this.scheduledUtcHours].sort((a, b) => a - b).join('/'));
    this.setRuntimeStatistic('fuzz-history-bars', String(this.historyBars));
    this.setRuntimeStatistic('fuzz-orders', String(this.transactions.ordersCount));
  }
}
