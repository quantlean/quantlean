// A strategy on tick data: SPY at tick resolution for one day (trade and quote ticks), the ticks of each slice split by
// type with their fields, the tick consolidators that a minute subscription refuses (TickConsolidator to bars,
// TickQuoteBarConsolidator to quote bars), an indicator registered on ticks through a consolidator, a market order filled
// from ticks, tick history, and the security cache's typed reads.
export class TickWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private slices = 0;
  private counted = 0;
  private trades = 0;
  private quotes = 0;
  private suspicious = 0;
  private exchanges = new Map<string, number>();
  private firstTrade = '';
  private firstQuote = '';
  private tradeBars = 0;
  private quoteBars = 0;
  private smaOnTicks!: SimpleMovingAverage;
  private ordered = false;
  private ticket: OrderTicket | null = null;
  private historyLine = '';
  private cacheLine = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Tick).symbol;
    const trades = new TickConsolidator(TimeSpan.fromMinutes(30));
    trades.dataConsolidated.add((s: object, bar: TradeBar) => { this.tradeBars++; });
    this.subscriptionManager.addConsolidator(this.spy, trades);
    const quotes = new TickQuoteBarConsolidator(TimeSpan.fromMinutes(30));
    quotes.dataConsolidated.add((s: object, bar: QuoteBar) => { this.quoteBars++; });
    this.subscriptionManager.addConsolidator(this.spy, quotes);
    this.smaOnTicks = new SimpleMovingAverage('smaOnTicks', 3);
    this.registerIndicator(this.spy, this.smaOnTicks, trades);
  }

  onData(data: Slice): void {
    if (!data.ticks.containsKey(this.spy)) return;
    this.slices++;
    const ticks = data.ticks.get(this.spy);
    if (this.time.getUTCHours() >= 11) { this.quit('enough ticks'); return; }
    // every tick is a proxy: the fields are inspected for the first half hour (about 400,000 ticks), the rest are counted
    if (this.time.getUTCHours() === 10) { this.counted += ticks.count; } else for (const tick of ticks) {
      if (tick.tickType === TickType.Trade) {
        this.trades++;
        if (tick.suspicious) this.suspicious++;
        this.exchanges.set(tick.exchange, (this.exchanges.get(tick.exchange) ?? 0) + 1);
        if (!this.firstTrade) this.firstTrade = `time=${tick.time.toISOString()} price=${tick.price} last=${tick.lastPrice} quantity=${tick.quantity} exchange=${tick.exchange} code=${tick.exchangeCode} sale=${tick.saleCondition} parsed=${tick.parsedSaleCondition}`;
      } else if (tick.tickType === TickType.Quote) {
        this.quotes++;
        if (!this.firstQuote) this.firstQuote = `time=${tick.time.toISOString()} bid=${tick.bidPrice}x${tick.bidSize} ask=${tick.askPrice}x${tick.askSize} price=${tick.price}`;
      }
    }
    if (!this.ordered && this.time.getUTCHours() === 10) {
      this.debug(`until ten: slices=${this.slices} trades=${this.trades} quotes=${this.quotes}`);
      this.ordered = true;
      this.ticket = this.marketOrder(this.spy, 10);
      // the bar-typed history refuses tick resolution in LEAN's words; ticks come as slices (a list of symbols) or typed
      let refused = '';
      try { this.history(this.spy, TimeSpan.fromMinutes(1), Resolution.Tick); } catch (e) { refused = String((e as Error).message).split('\n')[0].slice(0, 60); }
      const history = this.history([this.spy], TimeSpan.fromMinutes(1), Resolution.Tick).toArray();
      const ticks = history.flatMap((slice) => slice.ticks.containsKey(this.spy) ? [...slice.ticks.get(this.spy)] : []);
      const typed = this.history(Tick, this.spy, TimeSpan.fromMinutes(1), Resolution.Tick).toArray();
      this.historyLine = `history slices=${history.length} ticks=${ticks.length} trades=${ticks.filter((t) => t.tickType === TickType.Trade).length} quotes=${ticks.filter((t) => t.tickType === TickType.Quote).length} typed=${typed.length} spanOk=${ticks.length === 0 || ticks[ticks.length - 1].endTime.getTime() - ticks[0].time.getTime() <= 60_000} refused=${refused}`;
      const cache = this.securities.get(this.spy).cache;
      const all = [...cache.getAll(Tick)];
      this.cacheLine = `cache hasTick=${cache.hasData(Tick)} hasTradeBar=${cache.hasData(TradeBar)} ticks=${all.length} price=${cache.price > 0} bid=${cache.bidPrice > 0} ask=${cache.askPrice > 0} lastType=${cache.getData()?.constructor.name}`;
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`first trade ${this.firstTrade}`);
    this.debug(`first quote ${this.firstQuote}`);
    this.debug(this.historyLine);
    this.debug(this.cacheLine);
    const top = [...this.exchanges].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}=${v}`).join(' ');
    this.debug(`exchanges ${this.exchanges.size} top ${top}`);
    this.debug(`order status=${this.ticket ? OrderStatus[this.ticket.status] : 'none'} fill=${this.ticket?.averageFillPrice} events=${this.ticket?.orderEvents.count}`);
    this.debug(`end slices=${this.slices} trades=${this.trades} quotes=${this.quotes} counted=${this.counted} suspicious=${this.suspicious} tradeBars=${this.tradeBars} quoteBars=${this.quoteBars} smaReady=${this.smaOnTicks.isReady} smaSamples=${this.smaOnTicks.samples} holdings=${this.portfolio.get(this.spy).quantity}`);
  }
}
