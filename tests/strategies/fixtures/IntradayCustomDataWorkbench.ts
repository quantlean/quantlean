// Intraday custom data the way a user brings a CSV of their own: minute rows for one day kept in the object store, one type
// that sets only `time` (LEAN gives it the end time) and one that sets `endTime` a minute later, dense (fill-forward) and
// sparse, the data time zone, a Minute default resolution, and when each row reaches onData against the SPY bars.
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

class Span extends Pulse {
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    const point = super.reader(config, line, date, isLiveMode) as Span;
    if (point) point.endTime = new Date(point.time.getTime() + 60_000);
    return point;
  }
  isSparseData(): boolean { return true; }
}

export class IntradayCustomDataWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private pulse!: QCSymbol;
  private span!: QCSymbol;
  private rows: string[] = [];
  private spanRows: string[] = [];
  private fillForwarded = 0;
  private slicesWithPulse = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.objectStore.save('intraday/pulse.csv', 'time,level\n2013-10-07T09:31:00Z,1\n2013-10-07T09:32:00Z,2\n2013-10-07T10:00:00Z,3\n2013-10-07T15:59:00Z,4\n2013-10-07T16:00:00Z,5\n');
    this.pulse = this.addData(Pulse, 'PULSE').symbol; // default resolution: Minute
    this.span = this.addData(Span, 'SPAN', Resolution.Minute).symbol;
    this.debug(`subscriptions pulse=${Resolution[this.subscriptionManager.subscriptions.toArray().find((s) => s.symbol.equals(this.pulse))!.resolution]} fillForward=${this.subscriptionManager.subscriptions.toArray().find((s) => s.symbol.equals(this.pulse))!.fillDataForward} spanSparse=${this.subscriptionManager.subscriptions.toArray().find((s) => s.symbol.equals(this.span))!.isCustomData}`);
  }

  onData(data: Slice): void {
    if (data.containsKey(this.pulse)) {
      const p = data.get(this.pulse) as Pulse;
      this.slicesWithPulse++;
      if (p.isFillForward) this.fillForwarded++;
      else this.rows.push(`${this.time.toISOString().slice(11, 16)} level=${p.level} time=${p.time.toISOString().slice(11, 16)} end=${p.endTime.toISOString().slice(11, 16)} spyHere=${data.bars.containsKey(this.spy)}`);
    }
    if (data.containsKey(this.span)) {
      const s = data.get(this.span) as Span;
      if (!s.isFillForward) this.spanRows.push(`${this.time.toISOString().slice(11, 16)} level=${s.level} time=${s.time.toISOString().slice(11, 16)} end=${s.endTime.toISOString().slice(11, 16)}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`pulse rows ${this.rows.join(' | ')}`);
    this.debug(`span rows ${this.spanRows.join(' | ')}`);
    this.debug(`end slicesWithPulse=${this.slicesWithPulse} fillForwarded=${this.fillForwarded} pulsePrice=${this.securities.get(this.pulse).price} spanPrice=${this.securities.get(this.span).price}`);
  }
}
