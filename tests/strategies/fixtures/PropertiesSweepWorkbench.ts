// Every property of QCAlgorithm the API manifest lists, read through the bridge at three moments (initialize, the first bar,
// the end), with what came back: a primitive's value, a managed object's type, a collection's count. A few are used as a
// user would: the trading calendar's days, the statistics, the runtime statistics, the debug and log queues, the time keeper.
import manifest from '../../../api-manifest.json';

type Prop = { name: string; type?: { n: string }; static?: boolean };
type ManifestType = { fullName: string; props?: Prop[] };
const algorithmType = (manifest as { types: ManifestType[] }).types.find((t) => t.fullName === 'QuantConnect.Algorithm.QCAlgorithm')!;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));

export class PropertiesSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private seen = false;
  private failed: string[] = [];
  private shapes = new Map<string, string>();

  private describe(value: unknown): string {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    const t = typeof value;
    if (t === 'number' || t === 'boolean' || t === 'bigint') return `${t}:${String(value)}`;
    if (t === 'string') return `string:${(value as string).length > 24 ? (value as string).slice(0, 24) + '...' : value}`;
    if (value instanceof Date) return `Date:${value.toISOString()}`;
    if (t === 'function') return 'function';
    const name = (value as { constructor?: { name?: string } }).constructor?.name ?? 'object';
    const count = (value as { count?: unknown }).count;
    return typeof count === 'number' ? `${name}(count=${count})` : name;
  }

  private sweep(moment: string): void {
    const self = this as unknown as Record<string, unknown>;
    for (const p of algorithmType.props ?? []) {
      if (p.static) continue; // UtcNowProvider is a static Func<DateTime>, read below on the class
      const key = lowerFirst(p.name);
      try {
        const shape = this.describe(self[key]);
        const previous = this.shapes.get(p.name);
        // the shape of a property is recorded once; a change of kind between moments (a null that becomes an object) is noted
        if (previous === undefined) this.shapes.set(p.name, `${moment}:${shape}`);
        else if (previous.split(':').slice(1).join(':').split(':')[0] !== shape.split(':')[0]) this.shapes.set(p.name, `${previous} ${moment}:${shape}`);
      } catch (e) { this.failed.push(`${moment} ${p.name}: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); }
    }
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.setRuntimeStatistic('custom', '1');
    this.sweep('init');
  }

  onData(slice: Slice): void {
    if (this.seen || !slice.bars.containsKey(this.spy)) return;
    this.seen = true;
    this.sweep('bar');
    this.marketOrder(this.spy, 10);
    this.debug('a debug line');
    this.log('a log line');
  }

  onEndOfAlgorithm(): void {
    this.sweep('end');
    for (const f of this.failed) this.debug(`failed ${f}`);
    for (const [name, shape] of [...this.shapes].sort(([a], [b]) => a.localeCompare(b))) this.debug(`prop ${name} ${shape}`);
    // a few of them the way a user reads them, each on its own so that one refusal does not hide the others
    const usage: string[] = [];
    const use = (label: string, fn: () => unknown) => { try { usage.push(`${label}=${fn()}`); } catch (e) { usage.push(`${label}=error:${String((e as Error).message).split('\n')[0].slice(0, 80)}`); } };
    use('tradingDays', () => { const days = [...this.tradingCalendar.getTradingDays(new Date(Date.UTC(2013, 9, 7)), new Date(Date.UTC(2013, 9, 11)))]; return `${days.length}/${days.filter((d) => d.businessDay).length}`; });
    use('thanksgivingWeekBusinessDays', () => [...this.tradingCalendar.getDaysByType(TradingDayType.BusinessDay, new Date(Date.UTC(2013, 10, 25)), new Date(Date.UTC(2013, 10, 29)))].length);
    use('runtimeStatistics', () => [...this.runtimeStatistics.keys].sort().join('|'));
    use('statsSummary', () => this.statistics.summary.count > 0);
    use('statsTrades', () => this.statistics.totalPerformance.tradeStatistics.totalNumberOfTrades);
    use('debugQueue', () => [...this.debugMessages].length > 0);
    use('logQueue', () => [...this.logMessages].length);
    use('utcNowStatic', () => (QCAlgorithm as unknown as { utcNowProvider: () => Date }).utcNowProvider().getUTCFullYear() >= 2024);
    use('timeKeeper', () => this.timeKeeper.utcTime.toISOString());
    use('zone', () => this.timeZone.id);
    use('algorithmId', () => this.algorithmId);
    use('status', () => AlgorithmStatus[this.status]);
    use('mode', () => AlgorithmMode[this.algorithmMode]);
    use('target', () => DeploymentTarget[this.deploymentTarget]);
    use('flags', () => `${this.isWarmingUp}/${this.liveMode}/${this.accountCurrency}`);
    use('counts', () => `tags=${this.tags.count} insights=${this.insights.count} active=${this.activeSecurities.count} securities=${this.securities.count} universes=${this.universeManager.count}`);
    use('benchmark', () => this.benchmark.evaluate(this.time));
    use('currentSlice', () => this.currentSlice.time.toISOString());
    use('settings', () => `${this.settings.freePortfolioValuePercentage}/${this.settings.liquidateEnabled}`);
    use('subscriptions', () => this.subscriptionManager.count);
    this.debug(`usage ${usage.join(' ')}`);
    this.debug(`end props=${this.shapes.size} failed=${this.failed.length} nulls=${[...this.shapes.values()].filter((s) => /:null$/.test(s)).length}`);
  }
}
