// The slice by data type (slice.get(TradeBar), slice.get(QuoteBar), the typed dictionaries, allData), and consolidators
// registered three ways then removed one by one with the subscription's count checked (LEAN's SliceGetByType and
// ManuallyRemovedConsolidators examples in TypeScript): resolveConsolidator, createIndicatorName, registerIndicator with
// an explicit consolidator, subscriptionManager.addConsolidator, a JsConsolidator from scratch, removeConsolidator.
class HourQuoteConsolidator extends JsConsolidator {
  private working: QuoteBar | null = null;
  private readonly period = TimeSpan.fromHours(1);
  emitted = 0;
  constructor() { super(); this.inputType = QuoteBar; this.outputType = QuoteBar; }
  override update(data: IBaseData): void {
    const q = data as QuoteBar;
    if (this.working == null) this.working = new QuoteBar(q.time, q.symbol, q.bid, q.lastBidSize, q.ask, q.lastAskSize, this.period);
    else this.working.update(q.value, q.bid?.close ?? 0, q.ask?.close ?? 0, 0, q.lastBidSize, q.lastAskSize);
  }
  override scan(currentLocalTime: Date): void {
    if (this.working != null && currentLocalTime.getTime() >= this.working.endTime.getTime()) {
      this.emitted++;
      this.onDataConsolidated(this.working);
      this.working = null;
    }
  }
}

export class SliceTypesWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private lines: string[] = [];
  private consolidators: IDataConsolidator[] = [];
  private closeIdentity!: Identity; // not `identity`: that shadows the QCAlgorithm.identity(symbol) helper (the typings refuse it)
  private custom!: HourQuoteConsolidator;
  private typed = { trade: 0, quote: 0, tradeKeys: 0, allData: 0, byString: 0 };
  private identityUpdates = 0;
  private sawTypes = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    // case 1: a consolidator through registerIndicator
    const c1 = this.resolveConsolidator(this.spy, Resolution.Minute);
    this.consolidators.push(c1);
    const name = this.createIndicatorName(this.spy, 'close', Resolution.Minute);
    this.closeIdentity = new Identity(name);
    this.closeIdentity.updated.add(() => { this.identityUpdates++; });
    this.registerIndicator(this.spy, this.closeIdentity, c1);
    // case 2: through the subscription manager
    const c2 = this.resolveConsolidator(this.spy, Resolution.Minute);
    this.consolidators.push(c2);
    this.subscriptionManager.addConsolidator(this.spy, c2);
    // case 3: a JS consolidator from scratch
    this.custom = new HourQuoteConsolidator();
    this.consolidators.push(this.custom);
    this.subscriptionManager.addConsolidator(this.spy, this.custom);
    this.lines.push(`registered name=${name} identity=${this.closeIdentity.name} count=${this.consolidatorCount()} types=${c1.constructor.name}/${c2.constructor.name}/${this.custom.constructor.name}`);
  }

  private consolidatorCount(): number { return this.subscriptionManager.subscriptions.toArray().reduce((n, s) => n + s.consolidators.count, 0); }

  onData(slice: Slice): void {
    const trades = slice.get(TradeBar);
    const quotes = slice.get(QuoteBar);
    if (trades.containsKey(this.spy)) { this.typed.trade++; this.typed.tradeKeys += trades.count; }
    if (quotes.containsKey(this.spy)) this.typed.quote++;
    if (slice.containsKey('SPY')) this.typed.byString++;
    this.typed.allData += slice.allData.toArray().length; // declared IEnumerable: toArray(), the typings have no count on it
    if (!this.sawTypes && trades.containsKey(this.spy)) {
      this.sawTypes = true;
      const bar = trades.get(this.spy);
      this.lines.push(`types trades=${trades.constructor.name} bar=${bar.constructor.name} close=${bar.close} quote=${quotes.get(this.spy).constructor.name} getBySymbol=${slice.get(this.spy).constructor.name} ticks=${slice.get(Tick).count} hasTradeBars=${slice.hasData}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.lines.push(`before identity=${this.closeIdentity.current.value} updates=${this.identityUpdates} customEmitted=${this.custom.emitted} count=${this.consolidatorCount()}`);
    for (let i = 0; i < 3; i++) {
      this.subscriptionManager.removeConsolidator(this.spy, this.consolidators[i]);
      this.lines.push(`removed ${i} count=${this.consolidatorCount()} expected=${2 - i}`);
    }
    for (const l of this.lines) this.debug(`line ${l}`);
    this.debug(`end typed=${JSON.stringify(this.typed)}`);
  }
}
