// LEAN's universe selection models from TypeScript: the dollar volume selector, a scheduled selection model with a lambda,
// a manual model added next to them, universe settings per model, and the securities that come and go. Coarse data of
// March 2014, daily.
export class UniverseModelsWorkbench extends QCAlgorithm {
  private selections: string[] = [];
  private scheduled: string[] = [];
  private changes: string[] = [];

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 3, 28);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    // the fluent dollar volume selector: the top three by dollar volume of the whole coarse file
    this.addUniverse(this.universe.dollarVolume.top(3));
    // a scheduled selection: every day at midnight, a lambda returning symbols
    this.addUniverseSelection(new ScheduledUniverseSelectionModel(this.dateRules.everyDay(), this.timeRules.midnight, (dt: Date) => {
      this.scheduled.push(dt.toISOString().slice(0, 10));
      return dt.getUTCDate() % 2 === 0 ? [QCSymbol.create('BAC', SecurityType.Equity, Market.USA)] : [QCSymbol.create('AIG', SecurityType.Equity, Market.USA)];
    }));
    // a manual model with its own settings
    const settings = new UniverseSettings(Resolution.Daily, 1, true, false, TimeSpan.fromDays(1));
    this.addUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create('SPY', SecurityType.Equity, Market.USA)], settings));
    this.debug(`universes=${this.universeManager.count} types=${[...this.universeManager.values].map((u) => u.constructor.name).sort().join(',')}`);
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.changes.push(`${this.time.toISOString().slice(0, 10)}:+${[...changes.addedSecurities].map((s) => s.symbol.value).sort().join(',')}:-${[...changes.removedSecurities].map((s) => s.symbol.value).sort().join(',')}`);
  }

  onData(data: Slice): void {
    this.selections.push(`${this.time.toISOString().slice(0, 10)}:${[...this.activeSecurities.keys].map((k) => k.value).sort().join(',')}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end scheduled=${this.scheduled.join(',')} changes=${this.changes.join(' ')} active=${[...new Set(this.selections)].join(' ')} securities=${[...this.securities.keys].map((k) => k.value).sort().join(',')}`);
  }
}
