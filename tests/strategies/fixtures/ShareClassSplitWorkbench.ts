// A ticker change the way a user meets it: Google's share class split of 2014-04-02 (the stock traded as GOOG becomes
// GOOGL, the new class GOOCV becomes GOOG). What addEquity('GOOG') resolves to at the start date, the permanent ticker
// against the identifier, the SymbolChangedEvent in the slice and the hook, the dictionary key staying the same object,
// a position carried across the change, lookups by the old and the new ticker afterwards.
export class ShareClassSplitWorkbench extends QCAlgorithm {
  private goog!: QCSymbol;
  private goocv!: QCSymbol;
  private notes: string[] = [];
  private bars = { goog: 0, goocv: 0 };
  private bought = false;

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 10);
    this.setCash(1_000_000);
    this.goog = this.addEquity('GOOG', Resolution.Daily).symbol;
    this.goocv = this.addEquity('GOOCV', Resolution.Daily).symbol;
    this.notes.push(`init goog value=${this.goog.value} sid=${this.goog.id.toString()} sidTicker=${this.goog.id.symbol} | goocv value=${this.goocv.value} sid=${this.goocv.id.toString()} sidTicker=${this.goocv.id.symbol}`);
  }

  onData(data: Slice): void {
    if (data.bars.containsKey(this.goog)) this.bars.goog++;
    if (data.bars.containsKey(this.goocv)) this.bars.goocv++;
    if (!this.bought && data.bars.containsKey(this.goog)) {
      this.bought = true;
      this.marketOrder(this.goog, 10);
    }
    for (const e of data.symbolChangedEvents.values) {
      const security = this.securities.get(e.symbol);
      this.notes.push(`slice ${this.time.toISOString().slice(0, 10)} ${e.oldSymbol} -> ${e.newSymbol} symbol=${e.symbol.value} sameKey=${e.symbol.equals(this.goog) || e.symbol.equals(this.goocv)} securityTicker=${security.symbol.value} holdings=${this.portfolio.get(e.symbol).quantity}`);
    }
  }

  onSymbolChangedEvents(events: SymbolChangedEvents): void {
    this.notes.push(`hook ${[...events.values].map((e) => `${e.oldSymbol}->${e.newSymbol}`).join(',')}`);
  }

  onEndOfAlgorithm(): void {
    const byNew = this.securities.containsKey('GOOGL');
    const byOld = this.securities.containsKey('GOOG');
    this.notes.push(`end googValue=${this.goog.value} googSecurityTicker=${this.securities.get(this.goog).symbol.value} byNew=${byNew} byOld=${byOld} bars=${JSON.stringify(this.bars)} qty=${this.portfolio.get(this.goog).quantity}`);
    const history = this.history(this.goog, 12, Resolution.Daily).toArray();
    this.notes.push(`history ${history.length} ${history[0].symbol.value}:${history[0].endTime.toISOString().slice(0, 10)}:${history[0].close} .. ${history[history.length - 1].symbol.value}:${history[history.length - 1].endTime.toISOString().slice(0, 10)}:${history[history.length - 1].close}`);
    for (const n of this.notes) this.debug(n);
  }
}
