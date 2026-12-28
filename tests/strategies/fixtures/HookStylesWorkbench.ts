// The ways a user writes the hooks: a method, an arrow-function class field (to bind `this`), a hook defined on a base
// class two levels up, a hook added to the instance in the constructor, the C# spelling (OnSecuritiesChanged) and the
// Python spelling (on_end_of_day); and console output from a strategy (console.log/warn/error) next to this.log/debug/error.
abstract class Grandparent extends QCAlgorithm {
  protected notes: string[] = [];
  // the Python spelling of onEndOfDay(symbol); the declared parameter count still picks the overload
  on_end_of_day(symbol: QCSymbol): void { this.notes.push(`on_end_of_day(grandparent) ${symbol.value} ${this.time.toISOString().slice(0, 10)}`); }
}

abstract class Parent extends Grandparent {
  onOrderEvent(e: OrderEvent): void { this.notes.push(`orderEvent(parent) ${OrderStatus[e.status]}`); }
}

export class HookStylesWorkbench extends Parent {
  private spy!: QCSymbol;

  constructor() {
    super();
    // a hook put on the instance in the constructor
    (this as unknown as Record<string, unknown>).onWarmupFinished = () => { this.notes.push('warmupFinished(instance)'); };
    // the C# spelling of a hook
    (this as unknown as Record<string, unknown>).OnSecuritiesChanged = (changes: SecurityChanges) => { this.notes.push(`OnSecuritiesChanged(pascal) added=${changes.addedSecurities.count}`); };
  }

  // an arrow-function field, not a prototype method
  onData = (data: Slice): void => {
    if (!data.bars.containsKey(this.spy) || this.isWarmingUp) return;
    if (!this.portfolio.invested) { this.marketOrder(this.spy, 10); this.notes.push(`onData(arrow) ordered at ${this.time.toISOString().slice(11, 16)}`); }
  };

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.setWarmUp(1, Resolution.Daily);
    console.log('console.log from initialize');
    console.warn('console.warn from initialize');
    console.error('console.error from initialize');
    this.log('this.log from initialize');
    this.error('this.error from initialize');
  }

  onEndOfAlgorithm(): void {
    for (const n of this.notes) this.debug(`note ${n}`);
    this.debug(`end notes=${this.notes.length} orders=${this.transactions.ordersCount}`);
  }
}
