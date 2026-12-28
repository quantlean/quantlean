// Reads every property and field, and calls every argument-less query method (get*/is*/has*/to*/can*) and every query
// taking one Symbol (isMarketOpen, shortable, CUSIP, fundamentals, the last known price), of the objects a strategy holds, as the API manifest lists them, and sorts what throws into LEAN's own exceptions (fine: an equity has
// no strike price) and bridge failures (not fine: a member missing on the proxy, a conversion that fails, a bad handle).
import manifest from '../../../api-manifest.json';

type Member = { name: string; static?: boolean; get?: boolean; params?: unknown[]; indexParams?: unknown[] };
type ManifestType = { fullName: string; name: string; base?: { n: string }; props: Member[]; fields: Member[]; methods: (Member & { params: unknown[] })[] };

const types = (manifest as { types: ManifestType[] }).types;
const byFullName = new Map(types.map((t) => [t.fullName, t]));
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|not iterable|Marshal|MemberResolver/i;

export class ApiSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private _sma!: SimpleMovingAverage;
  private ticket: OrderTicket | null = null;
  private lastEvent: OrderEvent | null = null;
  private done = false;
  private report: string[] = [];
  private bridgeErrors: string[] = [];
  private leanErrors: string[] = [];
  private totals = { members: 0, ok: 0, leanErrors: 0, bridgeErrors: 0, objects: 0 };

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this._sma = this.sma(this.spy, 5, Resolution.Minute);
  }

  private typeChain(obj: object, fullName?: string): ManifestType[] {
    const name = obj.constructor.name;
    const candidates = fullName ? [byFullName.get(fullName)!] : types.filter((t) => t.name === name);
    if (!candidates.length) return [];
    // among same-named types take the one with most members (the public one, not a nested helper)
    let t: ManifestType | undefined = candidates.sort((a, b) => (b.props.length + b.methods.length) - (a.props.length + a.methods.length))[0];
    const chain: ManifestType[] = [];
    while (t) { chain.push(t); t = t.base ? byFullName.get(t.base.n) : undefined; }
    return chain;
  }

  private sweep(label: string, obj: object | null | undefined, fullName?: string): void {
    if (obj == null) { this.report.push(`${label}: null`); return; }
    const chain = this.typeChain(obj, fullName);
    if (!chain.length) { this.report.push(`${label}: no manifest type for ${obj.constructor.name}`); return; }
    this.totals.objects++;
    let ok = 0, lean = 0, bridge = 0;
    const seen = new Set<string>();
    for (const t of chain) {
      for (const m of [...t.props, ...t.fields]) {
        if (m.static || seen.has(m.name) || m.get === false || m.indexParams) continue; // indexers are get(key), not a property
        seen.add(m.name);
        this.read(label, obj, lowerFirst(m.name), (r) => { if (r === 'ok') ok++; else if (r === 'lean') lean++; else bridge++; });
      }
      for (const m of t.methods) {
        if (m.static || seen.has(m.name)) continue;
        const symbolQuery = m.params.length === 1 && (m.params[0] as { type?: { n: string } }).type?.n === 'QuantConnect.Symbol' && !/^(On|Set|Remove|Liquidate|Add)/.test(m.name);
        if (!(m.params.length === 0 && /^(get|is|has|to|can)[A-Z]/.test(m.name)) && !symbolQuery) continue;
        seen.add(m.name);
        this.read(label, obj, lowerFirst(m.name), (r) => { if (r === 'ok') ok++; else if (r === 'lean') lean++; else bridge++; }, true, symbolQuery ? [this.spy] : []);
      }
    }
    this.totals.members += ok + lean + bridge; this.totals.ok += ok; this.totals.leanErrors += lean; this.totals.bridgeErrors += bridge;
    this.report.push(`${label}(${chain[0].name}): ok=${ok} lean=${lean} bridge=${bridge}`);
  }

  private read(label: string, obj: object, name: string, tally: (r: 'ok' | 'lean' | 'bridge') => void, call = false, args: unknown[] = []): void {
    try {
      const value = (obj as Record<string, unknown>)[name];
      if (call) {
        if (typeof value !== 'function') throw new TypeError(`${name} is not a function`);
        (value as (...a: unknown[]) => unknown).apply(obj, args);
      } else if (value === undefined) {
        throw new TypeError(`${name} read as undefined`);
      }
      tally('ok');
    } catch (e) {
      const message = String((e as Error)?.message ?? e).split('\n')[0];
      if (BRIDGE_ERROR.test(message)) { this.bridgeErrors.push(`${label}.${name}: ${message.slice(0, 140)}`); tally('bridge'); } else { this.leanErrors.push(`${label}.${name}: ${message.slice(0, 100)}`); tally('lean'); }
    }
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    this.ticket = this.marketOrder(this.spy, 10, false, 'sweep');
    const security = this.securities.get(this.spy);
    const bar = data.bars.get(this.spy);
    this.sweep('algorithm', this, 'QuantConnect.Algorithm.QCAlgorithm'); // the strategy's own class is not in the manifest: its base is
    this.sweep('slice', data);
    this.sweep('tradeBar', bar);
    this.sweep('quoteBar', data.quoteBars.get(this.spy));
    this.sweep('symbol', this.spy);
    this.sweep('securityIdentifier', this.spy.id);
    this.sweep('security', security);
    this.sweep('holding', this.portfolio.get(this.spy));
    this.sweep('portfolio', this.portfolio);
    this.sweep('cashBook', this.portfolio.cashBook);
    this.sweep('cash', this.portfolio.cashBook.get('USD'));
    this.sweep('securities', this.securities);
    this.sweep('transactions', this.transactions);
    this.sweep('ticket', this.ticket);
    this.sweep('order', this.transactions.getOrderById(this.ticket.orderId));
    this.sweep('orderEvent', this.lastEvent);
    this.sweep('exchange', security.exchange);
    this.sweep('hours', security.exchange.hours);
    this.sweep('symbolProperties', security.symbolProperties);
    this.sweep('cache', security.cache);
    this.sweep('sma', this._sma);
    this.sweep('point', this._sma.current);
    this.sweep('schedule', this.schedule);
    this.sweep('dateRules', this.dateRules);
    this.sweep('timeRules', this.timeRules);
    this.sweep('subscriptionManager', this.subscriptionManager);
    this.sweep('settings', this.settings);
    this.sweep('brokerageModel', this.brokerageModel);
    this.sweep('universeSettings', this.universeSettings);
    this.sweep('timeKeeper', this.timeKeeper);
    this.sweep('insight', Insight.price(this.spy, TimeSpan.fromDays(1), InsightDirection.Up));
  }

  onOrderEvent(e: OrderEvent): void { this.lastEvent = e; }

  onEndOfAlgorithm(): void {
    for (const r of this.report) this.debug(`sweep ${r}`);
    for (const b of this.bridgeErrors) this.debug(`bridge ${b}`);
    for (const l of this.leanErrors) this.debug(`lean ${l}`);
    this.debug(`end ${JSON.stringify(this.totals)}`);
  }
}
