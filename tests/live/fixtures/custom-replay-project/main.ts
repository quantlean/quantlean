// Custom data through the live feed: a JsData type whose rows sit in the object store is read by LEAN's live custom data
// exchange, which the host pumps on every step (NodeLiveDataFeed.PumpCustomData) instead of a consumer thread. The strategy
// runs as a backtest and as a live replay on a manual clock: each row must reach onData at the same slice time either way.
class Pulse extends JsData {
  declare level: number;
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('intraday/pulse.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    const [stamp, level] = line.split(',');
    const point = new Pulse();
    point.symbol = config.symbol;
    point.time = new Date(stamp); // the wall clock of the data time zone (New York by default)
    point.level = Number(level);
    point.value = point.level;
    return point;
  }
  defaultResolution(): Resolution { return Resolution.Minute; }
  supportedResolutions(): ManagedList<Resolution> { return [Resolution.Minute, Resolution.Hour] as unknown as ManagedList<Resolution>; }
}

export class CustomReplay extends QCAlgorithm {
  private spy!: QCSymbol;
  private pulse!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    // raw normalization because live equity data is never price adjusted; the SPY bars drive the replay's clock
    this.spy = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 0, false, DataNormalizationMode.Raw).symbol;
    this.objectStore.save('intraday/pulse.csv', 'time,level\n2013-10-07T09:31:00Z,1\n2013-10-07T09:32:00Z,2\n2013-10-07T10:00:00Z,3\n2013-10-07T15:59:00Z,4\n2013-10-07T16:00:00Z,5\n');
    this.pulse = this.addData(Pulse, 'PULSE', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!data.containsKey(this.pulse)) return;
    const point = data.get(this.pulse) as Pulse;
    if (point.isFillForward) return;
    this.debug(`Custom level=${point.level} time=${point.time.toISOString().slice(11, 16)} end=${point.endTime.toISOString().slice(11, 16)} at=${this.time.toISOString().slice(11, 16)}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`End ${this.time.toISOString()}`);
  }
}
