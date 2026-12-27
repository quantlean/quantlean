// Universes from data: the ETF constituents of SPY (LEAN's sample has 2020-11-30 and 12-01) filtered by weight, a universe
// built from a custom data type (one row per date listing tickers, kept in the object store), Universe.unchanged, the
// universe settings, and what onSecuritiesChanged reports day by day.
class TickerList extends JsData {
  declare tickers: string;
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('universe/tickers.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('date')) return null!;
    const [day, tickers] = line.split(',');
    const point = new TickerList();
    point.symbol = config.symbol;
    point.time = new Date(`${day}T00:00:00Z`);
    point.endTime = new Date(point.time.getTime() + 24 * 3600 * 1000);
    point.tickers = tickers;
    point.value = tickers.split('|').length;
    return point;
  }
}

export class UniverseDataWorkbench extends QCAlgorithm {
  private changes: string[] = [];
  private etfSelections: string[] = [];
  private customSelections: string[] = [];
  private checks: string[] = [];

  initialize(): void {
    this.setStartDate(2020, 11, 30);
    this.setEndDate(2020, 12, 3);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.universeSettings.minimumTimeInUniverse = TimeSpan.Zero;
    const spy = this.addEquity('SPY', Resolution.Daily).symbol;
    // the five heaviest constituents of SPY
    const etf = this.addUniverse(this.universe.etf(spy, this.universeSettings, (constituents: Enumerable<ETFConstituentUniverse>) => {
      const rows = constituents.toArray().filter((c) => c.weight != null);
      const top = rows.sort((a, b) => b.weight! - a.weight!).slice(0, 5);
      this.etfSelections.push(`${this.time.toISOString().slice(0, 10)}:${rows.length}:${top.map((c) => c.symbol.value).join(',')}`);
      return top.map((c) => c.symbol);
    }));
    this.checks.push(`etfUniverse=${etf.constructor.name} settings=${Resolution[etf.universeSettings.resolution]}`);
    // a custom data universe: the object store holds the list per date (written here so that the fixture is self-contained)
    this.objectStore.save('universe/tickers.csv', 'date,tickers\n2020-11-29,IBM|GOOG\n2020-11-30,IBM|GOOG\n2020-12-01,IBM|FB\n2020-12-02,FB\n');
    const custom = this.addUniverse(TickerList, 'ticker-list', Resolution.Daily, (points: Enumerable<BaseData>) => {
      const rows = points.toArray() as TickerList[];
      const last = rows[rows.length - 1];
      this.customSelections.push(`${this.time.toISOString().slice(0, 10)}:${rows.length}:${last.tickers}@${last.endTime.toISOString().slice(0, 10)}`);
      if (last.tickers === 'FB') return Universe.Unchanged;
      return last.tickers.split('|');
    });
    this.checks.push(`customUniverse=${custom.constructor.name} universes=${this.universeManager.count}`);
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.changes.push(`${this.time.toISOString().slice(0, 10)} +${[...changes.addedSecurities].map((s) => s.symbol.value).sort().join(',')} -${[...changes.removedSecurities].map((s) => s.symbol.value).sort().join(',')}`);
  }

  onEndOfAlgorithm(): void {
    for (const c of this.checks) this.debug(`check ${c}`);
    this.debug(`etf ${this.etfSelections.join(' ')}`);
    this.debug(`custom ${this.customSelections.join(' ')}`);
    for (const c of this.changes) this.debug(`changes ${c}`);
    this.debug(`end active=${[...this.activeSecurities.keys].map((k) => k.value).sort().join(',')} universes=${this.universeManager.count} members=${[...this.universeManager.values].map((u) => `${u.constructor.name}:${u.members.count}`).sort().join(' ')}`);
  }
}
