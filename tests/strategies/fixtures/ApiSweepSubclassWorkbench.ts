// The API sweep (modules/api-sweep.ts) over objects whose managed type was emitted for a JavaScript class: an indicator
// written in TypeScript, a consolidator written from scratch, a custom data point; read as their managed base types
// (Indicator, JsConsolidator, JsData with DynamicData behind), after a day of updates. A member defined by the JS class
// (isReady, inputType, a dynamic column) must read through the proxy like a managed one.
import { Sweeper } from './modules/api-sweep';

class JsAverage extends Indicator {
  private readonly values: number[] = [];
  private readonly period: number;
  constructor(name: string, period: number) { super(name); this.period = period; }
  get isReady(): boolean { return this.values.length >= this.period; }
  protected computeNextValue(input: IndicatorDataPoint): number {
    this.values.push(input.value);
    if (this.values.length > this.period) this.values.shift();
    return this.values.reduce((a, b) => a + b, 0) / this.values.length;
  }
}

class HourConsolidator extends JsConsolidator {
  private working: TradeBar | null = null;
  emitted = 0;
  constructor() { super(); this.inputType = TradeBar; this.outputType = TradeBar; }
  override update(data: IBaseData): void {
    const bar = data as TradeBar;
    if (this.working == null) this.working = new TradeBar(bar.time, bar.symbol, bar.open, bar.high, bar.low, bar.close, bar.volume, TimeSpan.fromHours(1));
    else this.working.update(bar.close, bar.close, bar.close, bar.volume, 0, 0);
  }
  override scan(currentLocalTime: Date): void {
    if (this.working != null && currentLocalTime.getTime() >= this.working.endTime.getTime()) { this.emitted++; this.onDataConsolidated(this.working); this.working = null; }
  }
}

class Pulse extends JsData {
  declare level: number;
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('sweep/pulse.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    if (!line || line.startsWith('time')) return null!;
    const [stamp, level] = line.split(',');
    const point = new Pulse();
    point.symbol = config.symbol;
    point.time = new Date(stamp);
    point.level = Number(level);
    point.value = point.level;
    return point;
  }
  defaultResolution(): Resolution { return Resolution.Minute; }
}

export class ApiSweepSubclassWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private pulse!: QCSymbol;
  private average!: JsAverage;
  private consolidator!: HourConsolidator;
  private lastPulse: Pulse | null = null;
  private sweeper!: Sweeper;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.objectStore.save('sweep/pulse.csv', 'time,level\n2013-10-07T09:31:00Z,1\n2013-10-07T10:00:00Z,2\n2013-10-07T15:59:00Z,3\n');
    this.pulse = this.addData(Pulse, 'PULSE').symbol;
    this.average = new JsAverage('jsAverage', 5);
    this.registerIndicator(this.spy, this.average, Resolution.Minute);
    this.consolidator = new HourConsolidator();
    this.subscriptionManager.addConsolidator(this.spy, this.consolidator);
    this.sweeper = new Sweeper(this.spy);
  }

  onData(data: Slice): void {
    if (data.containsKey(this.pulse)) this.lastPulse = data.get(this.pulse) as Pulse;
  }

  onEndOfAlgorithm(): void {
    this.sweeper.sweep('jsIndicator', this.average, 'QuantConnect.Indicators.Indicator');
    this.sweeper.sweep('jsIndicatorPoint', this.average.current);
    this.sweeper.sweep('jsIndicatorWindow', this.average.window);
    this.sweeper.sweep('jsConsolidator', this.consolidator, 'QuantConnect.Node.JsConsolidator');
    this.sweeper.sweep('jsConsolidated', this.consolidator.consolidated);
    this.sweeper.sweep('jsData', this.lastPulse, 'QuantConnect.Node.JsData');
    this.sweeper.sweep('jsDataSymbol', this.lastPulse?.symbol);
    this.debug(`state average=${this.average.isReady}:${this.average.current.value.toFixed(4)}:${this.average.samples} consolidator=${this.consolidator.emitted}:${this.consolidator.consolidated?.constructor.name} pulse=${this.lastPulse?.level}:${this.lastPulse?.value}`);
    this.sweeper.print(this);
  }
}
