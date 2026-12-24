// A coarse universe: every day LEAN hands the CoarseFundamental rows (price, volume, dollar volume) of all equities in the
// data folder to the selection function, which returns the symbols to hold. The data comes from `quantlean data generate
// --include-coarse` (random tickers, see README), so the exact tickers change with --random-seed.
export class CoarseTopDollarVolume extends QCAlgorithm {
  private readonly count = 3;
  private changes: SecurityChanges | null = null;

  initialize(): void {
    this.setStartDate(2024, 1, 8);
    this.setEndDate(2024, 1, 31);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse((coarse: Iterable<CoarseFundamental>) => {
      const rows = [...coarse].filter((c) => c.price > 1).sort((a, b) => b.dollarVolume - a.dollarVolume);
      return rows.slice(0, this.count).map((c) => c.symbol);
    });
  }

  onData(data: Slice): void {
    if (this.changes === null) return;
    for (const removed of this.changes.removedSecurities) if (removed.invested) this.liquidate(removed.symbol);
    for (const added of this.changes.addedSecurities) {
      // a security selected today may not have a bar yet: trade it when it does (data.bars has it) or on a later slice
      if (data.bars.containsKey(added.symbol) && added.price > 0) this.setHoldings(added.symbol, 1 / this.count);
    }
    this.changes = null;
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.changes = changes;
    this.debug(`${this.time.toISOString().slice(0, 10)} universe: +${[...changes.addedSecurities].map((s) => s.symbol.value).join(',')} -${[...changes.removedSecurities].map((s) => s.symbol.value).join(',')}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`held ${this.portfolio.totalHoldingsValue.toFixed(2)} of holdings at the end, ${this.transactions.ordersCount} orders`);
  }
}
