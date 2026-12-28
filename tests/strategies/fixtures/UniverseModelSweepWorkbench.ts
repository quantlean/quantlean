// LEAN's universe selection models side by side, on the coarse fundamental window of March 2014 (daily): the coarse model
// with a JS selector, the fundamental model (coarse fields; LEAN's sample has no fine files), the EMA cross model, QC500,
// the fine model (its fine step has no data), the inception-date model (a JS object as Dictionary<string, DateTime>), the
// custom model (a JS function returning tickers), a composite of a manual and a custom model, a scheduled model with a time
// zone, and three of the static ETF lists. The fixture reports the universes, what each selected and the securities that
// came and went.
export class UniverseModelSweepWorkbench extends QCAlgorithm {
  private calls = new Map<string, number>();
  private added = new Map<string, number>();
  private removed = 0;
  private count(name: string): void { this.calls.set(name, (this.calls.get(name) ?? 0) + 1); }

  initialize(): void {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 3, 28);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    const symbol = (t: string) => QCSymbol.create(t, SecurityType.Equity, Market.USA);
    this.addUniverseSelection(new CoarseFundamentalUniverseSelectionModel((coarse: Enumerable<CoarseFundamental>) => {
      this.count('coarse');
      return [...coarse].filter((c) => c.hasFundamentalData && c.price > 0).sort((a, b) => b.dollarVolume - a.dollarVolume).slice(0, 2).map((c) => c.symbol);
    }));
    this.addUniverseSelection(new FundamentalUniverseSelectionModel((fundamentals: Enumerable<Fundamental>) => {
      this.count('fundamental');
      return [...fundamentals].filter((f) => f.price > 100).sort((a, b) => a.symbol.value.localeCompare(b.symbol.value)).slice(0, 2).map((f) => f.symbol);
    }));
    this.addUniverseSelection(new EmaCrossUniverseSelectionModel(2, 3, 2));
    this.addUniverseSelection(new QC500UniverseSelectionModel());
    this.addUniverseSelection(new FineFundamentalUniverseSelectionModel(
      (coarse: Enumerable<CoarseFundamental>) => { this.count('fineCoarse'); return [...coarse].filter((c) => c.symbol.value === 'AAPL' || c.symbol.value === 'IBM').map((c) => c.symbol); },
      (fine: Enumerable<FineFundamental>) => { this.count('fine'); const rows = [...fine]; this.count(`fineRows${rows.length}`); return rows.map((f) => f.symbol); },
    ));
    this.addUniverseSelection(new InceptionDateUniverseSelectionModel('inception', { SPY: new Date(Date.UTC(2014, 2, 26)), BAC: new Date(Date.UTC(2014, 2, 27)), FAKE: new Date(Date.UTC(2015, 0, 1)) }));
    this.addUniverseSelection(new CustomUniverseSelectionModel('custom', (dt: Date) => { this.count('custom'); return dt.getUTCDate() % 2 === 0 ? ['IBM'] : ['IBM', 'AIG']; }));
    this.addUniverseSelection(new CompositeUniverseSelectionModel(new ManualUniverseSelectionModel([symbol('GOOG')]), new CustomUniverseSelectionModel('composite-custom', (dt: Date) => { this.count('compositeCustom'); return ['SPY']; })));
    this.addUniverseSelection(new ScheduledUniverseSelectionModel(TimeZones.NewYork, this.dateRules.everyDay(), this.timeRules.midnight, (dt: Date) => { this.count('scheduled'); return [symbol('NFLX')]; }));
    this.addUniverseSelection(new TechnologyETFUniverse());
    this.addUniverseSelection(new EnergyETFUniverse());
    this.addUniverseSelection(new MetalsETFUniverse());
    this.debug(`universes count=${this.universeManager.count} types=${[...this.universeManager.values].map((u) => u.constructor.name).sort().join(',')}`);
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    for (const s of changes.addedSecurities) this.added.set(s.symbol.value, (this.added.get(s.symbol.value) ?? 0) + 1);
    this.removed += changes.removedSecurities.count;
  }

  onEndOfAlgorithm(): void {
    let fundamentalIndex = 0;
    const members = [...this.universeManager].map((kvp) => {
      const raw = kvp.key.value.split(' ')[0].replace(/^qc-universe-/, '').toLowerCase();
      const name = /^fundamentaluniverse-usa-\d+-[0-9a-f-]+$/.test(raw) ? `fundamental-${++fundamentalIndex}:${kvp.value.constructor.name}` : raw.replace(/-[0-9a-f]{8}-[0-9a-f-]{27}$/, '');
      return `${name}=${kvp.value.members.count}`;
    });
    for (const m of members.sort()) this.debug(`member ${m}`);
    this.debug(`calls ${[...this.calls].sort().map(([k, v]) => `${k}=${v}`).join(' ')}`);
    const named = ['SPY', 'AAPL', 'IBM', 'BAC', 'AIG', 'GOOG', 'NFLX', 'FAKE', 'XLE', 'XLK', 'GLD'].map((t) => `${t}=${this.added.get(t) ?? 0}`).join(' ');
    this.debug(`added ${named}`);
    this.debug(`end universes=${this.universeManager.count} securities=${this.securities.count} active=${this.activeSecurities.count} addedDistinct=${this.added.size} removed=${this.removed}`);
  }
}
