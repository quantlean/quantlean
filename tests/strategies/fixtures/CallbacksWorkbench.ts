// Every hook of QCAlgorithm a strategy can override, counted: onData, onEndOfTimeStep, onEndOfDay with and without a
// symbol (the parameterless C# overload is not called once OnEndOfDay(Symbol) is overridden, as in C#), onWarmupFinished, onSecuritiesChanged (a security added
// mid-run and one removed), onOrderEvent, onDividends and onSplits (AAPL's 7:1 split of 2014-06-09), onEndOfAlgorithm,
// onFrameworkData and onFrameworkSecuritiesChanged (the framework hooks run when a model is set), onMarginCallWarning.
// The order of the hooks within a day is recorded once.
export class CallbacksWorkbench extends QCAlgorithm {
  private aapl!: QCSymbol;
  private counts = new Map<string, number>();
  private endOfDayArgs: string[] = [];
  private firstDayOrder: string[] = [];
  private firstDay = '';
  private changes: string[] = [];
  private splitLines: string[] = [];
  private warmupFinishedAt = '';
  private firstDataAt = '';

  private hit(name: string): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    const day = this.time.toISOString().slice(0, 10);
    if (!this.firstDay) this.firstDay = day;
    if (day === this.firstDay && (this.firstDayOrder.length === 0 || this.firstDayOrder[this.firstDayOrder.length - 1] !== name)) this.firstDayOrder.push(name);
  }

  initialize(): void {
    this.setStartDate(2014, 6, 6);
    this.setEndDate(2014, 6, 10);
    this.setCash(100000);
    this.aapl = this.addEquity('AAPL', Resolution.Hour, Market.USA, true, 1, false, DataNormalizationMode.Raw).symbol;
    this.setWarmUp(1, Resolution.Daily);
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, TimeSpan.fromDays(5)));
    this.setPortfolioConstruction(new NullPortfolioConstructionModel());
    this.schedule.on(this.dateRules.on(2014, 6, 9), this.timeRules.at(11, 0), () => { this.addEquity('IBM', Resolution.Hour); this.hit('scheduled'); });
    this.schedule.on(this.dateRules.on(2014, 6, 10), this.timeRules.at(11, 0), () => { this.removeSecurity(QCSymbol.create('IBM', SecurityType.Equity, Market.USA)); });
  }

  onData(slice: Slice): void {
    this.hit('onData');
    if (this.isWarmingUp) { this.hit('onData(warmup)'); return; }
    if (!this.firstDataAt) this.firstDataAt = this.time.toISOString();
    if (slice.splits.containsKey(this.aapl)) {
      const s = slice.splits.get(this.aapl);
      this.splitLines.push(`slice split ${SplitType[s.type]} factor=${s.splitFactor} price=${s.referencePrice} at ${this.time.toISOString()}`);
    }
    if (!this.portfolio.invested && this.time.getUTCDate() === 6) this.marketOrder(this.aapl, 10);
  }

  onEndOfTimeStep(): void { this.hit('onEndOfTimeStep'); }
  onWarmupFinished(): void { this.hit('onWarmupFinished'); this.warmupFinishedAt = this.time.toISOString(); }
  onEndOfDay(symbol: QCSymbol): void {
    this.hit('onEndOfDay');
    this.endOfDayArgs.push(`${this.time.toISOString().slice(0, 10)}:${symbol ? symbol.value : 'none'}`);
  }
  onSecuritiesChanged(changes: SecurityChanges): void {
    this.hit('onSecuritiesChanged');
    this.changes.push(`${this.time.toISOString()} +${[...changes.addedSecurities].map((s) => s.symbol.value).sort().join(',')} -${[...changes.removedSecurities].map((s) => s.symbol.value).sort().join(',')} count=${changes.count}`);
  }
  onFrameworkData(slice: Slice): void { this.hit('onFrameworkData'); super.onFrameworkData(slice); }
  onFrameworkSecuritiesChanged(changes: SecurityChanges): void { this.hit('onFrameworkSecuritiesChanged'); super.onFrameworkSecuritiesChanged(changes); }
  onOrderEvent(orderEvent: OrderEvent): void { this.hit(`onOrderEvent:${OrderStatus[orderEvent.status]}`); }
  onDividends(dividends: Dividends): void { this.hit('onDividends'); for (const d of dividends.values) this.splitLines.push(`dividend ${d.symbol.value} ${d.distribution} at ${this.time.toISOString()}`); }
  onSplits(splits: Splits): void {
    this.hit('onSplits');
    for (const s of splits.values) this.splitLines.push(`onSplits ${s.symbol.value} ${SplitType[s.type]} factor=${s.splitFactor} price=${s.referencePrice} at ${this.time.toISOString()} holdings=${this.portfolio.get(this.aapl).quantity}@${this.portfolio.get(this.aapl).averagePrice}`);
  }
  onMarginCallWarning(): void { this.hit('onMarginCallWarning'); }
  onDelistings(delistings: Delistings): void { this.hit('onDelistings'); }
  onSymbolChangedEvents(symbolsChanged: SymbolChangedEvents): void { this.hit('onSymbolChangedEvents'); }

  onEndOfAlgorithm(): void {
    this.hit('onEndOfAlgorithm');
    this.debug(`counts ${[...this.counts].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    this.debug(`firstDay ${this.firstDay} order=${this.firstDayOrder.join('>')}`);
    this.debug(`endOfDay ${this.endOfDayArgs.join(' ')}`);
    this.debug(`warmupFinishedAt=${this.warmupFinishedAt} firstDataAt=${this.firstDataAt}`);
    for (const c of this.changes) this.debug(`changes ${c}`);
    for (const s of this.splitLines) this.debug(s);
  }
}
