// A coarse fundamental universe written as a filter function: the selection changes with the data, securities come and go,
// a security initializer seeds prices, universe settings apply to the new securities, the universe collections are inspected.
export class UniverseWorkbench extends QCAlgorithm {
  private readonly wanted = ['SPY', 'AAPL', 'IBM', 'BAC', 'AIG'];
  private day = 0;
  private selections: string[] = [];
  private changes: string[] = [];
  private seeded: string[] = [];
  private pending: SecurityChanges | null = null;

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 4);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.universeSettings.leverage = 2;
    this.universeSettings.fillForward = true;
    this.universeSettings.minimumTimeInUniverse = TimeSpan.fromDays(1);
    this.setSecurityInitializer((security: Security) => {
      this.seeded.push(security.symbol.value);
      new FuncSecuritySeeder((s: Security) => this.getLastKnownPrices(s)).seedSecurity(security);
    });
    this.addUniverse((coarse: Iterable<CoarseFundamental>) => {
      this.day++;
      // rotate: two of the five tickers a day, in file order, and only rows that have a price
      const rows = [...coarse].filter((c) => this.wanted.includes(c.symbol.value) && c.price > 0).sort((a, b) => a.symbol.value.localeCompare(b.symbol.value));
      const picked = rows.filter((_, i) => (i + this.day) % 5 < 2);
      this.selections.push(`${this.time.toISOString().slice(0, 10)}:${picked.map((c) => c.symbol.value).join('+')}`);
      return picked.map((c) => c.symbol);
    });
    this.debug(`universes=${this.universeManager.count} keys=${[...this.universeManager.keys].map((k) => k.value).join(',')}`);
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.pending = changes;
    this.changes.push(`${this.time.toISOString().slice(0, 10)}:+${[...changes.addedSecurities].map((s) => `${s.symbol.value}(${s.price > 0 ? 'priced' : 'noprice'},lev${s.leverage})`).join(',')}:-${[...changes.removedSecurities].map((s) => s.symbol.value).join(',')}`);
  }

  onData(data: Slice): void {
    if (!this.pending) return;
    for (const removed of this.pending.removedSecurities) if (removed.invested) this.liquidate(removed.symbol);
    for (const added of this.pending.addedSecurities) if (data.bars.containsKey(added.symbol)) this.setHoldings(added.symbol, 0.4);
    this.pending = null;
  }

  onEndOfAlgorithm(): void {
    const active = [...this.activeSecurities.keys].map((k) => k.value).sort().join(',');
    const all = [...this.securities.keys].map((k) => k.value).sort().join(',');
    this.debug(`end selections=${this.selections.join(' ')} changes=${this.changes.join(' ')} seeded=${this.seeded.sort().join(',')} active=${active} all=${all} orders=${this.transactions.ordersCount}`);
  }
}
