// Custom data in TypeScript: a type extending JsData served from the object store, with dynamic columns, its own time
// zone and resolution rules; linked to an underlying; consolidated; read back through history. Logs what the test checks.

export class WeeklyScore extends JsData {
  [column: string]: any;

  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('custom/weekly-score.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }

  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('date')) return null!;
    const [day, score, label] = line.split(',');
    const point = new WeeklyScore();
    point.symbol = config.symbol;
    point.time = new Date(`${day}T00:00:00Z`);
    point.endTime = new Date(point.time.getTime() + 86_400_000);
    point.value = Number(score);
    point.score = Number(score);
    point.label = label;
    return point;
  }

  dataTimeZone(): any { return TimeZones.Utc; }
  requiresMapping(): boolean { return false; }
  isSparseData(): boolean { return true; }
  defaultResolution(): Resolution { return Resolution.Daily; }
  supportedResolutions(): any { return [Resolution.Daily]; }
}

export class CustomDataWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private score!: QCSymbol;
  private linked!: QCSymbol;
  private points: string[] = [];
  private linkedPoints = 0;
  private consolidated: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    const rows = ['date,score,label'];
    for (const [d, s, l] of [['2013-10-03', '0.2', 'calm'], ['2013-10-04', '0.6', 'bullish'], ['2013-10-07', '-0.3', 'bearish'], ['2013-10-08', '0.1', 'calm'], ['2013-10-09', '0.8', 'bullish'], ['2013-10-10', '0.7', 'bullish'], ['2013-10-11', '-0.5', 'bearish']]) rows.push(`${d},${s},${l}`);
    this.objectStore.save('custom/weekly-score.csv', rows.join('\n'));
    this.spy = this.addEquity('SPY', Resolution.Daily).symbol;
    this.score = this.addData(WeeklyScore, 'SCORE', Resolution.Daily).symbol;
    this.linked = this.addData(WeeklyScore, this.spy, Resolution.Daily).symbol;
    this.debug(`symbols score=${this.score.value} type=${SecurityType[this.score.securityType]} linked=${this.linked.value} hasUnderlying=${this.linked.hasUnderlying} underlying=${this.linked.hasUnderlying ? this.linked.underlying.value : '-'}`);

    this.consolidate(this.score, TimeSpan.fromDays(2), (bar: BaseData) => { this.consolidated.push(`${bar.endTime.toISOString().slice(0, 10)}=${bar.value}`); });

    const history = this.history(WeeklyScore, this.score, 5, Resolution.Daily).toArray();
    this.debug(`history ${history.length} points: ${history.map((p) => `${p.endTime.toISOString().slice(0, 10)}:${(p as WeeklyScore).label}`).join(' ')}`);
  }

  onData(data: Slice): void {
    const all = data.get(WeeklyScore);
    if (all.containsKey(this.score)) {
      const point = all.get(this.score) as WeeklyScore;
      this.points.push(`${this.time.toISOString().slice(0, 10)}:${point.score}:${point.label}:${this.securities.get(this.score).price}`);
      if (point.score > 0.5 && !this.portfolio.invested) this.setHoldings(this.spy, 1);
      else if (point.score < 0 && this.portfolio.invested) this.liquidate(this.spy);
    }
    if (data.containsKey(this.linked)) this.linkedPoints++;
  }

  onEndOfAlgorithm(): void {
    this.debug(`end points=${this.points.join(' ')} linked=${this.linkedPoints} consolidated=${this.consolidated.join(' ')} orders=${this.transactions.ordersCount} invested=${this.portfolio.invested}`);
  }
}
