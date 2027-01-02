// The Interop entry points at their edges: a dynamic member with an empty name, lazy enumeration broken off early against the
// history provider's data point count, a Symbol against a ticker in another case, type lookup by full name, and iterators
// taken by hand and dropped (their managed enumerators must go with the sweep, not stay for the run).
import * as fs from 'node:fs';

/** a custom type whose supportedResolutions() comes back as a typed array of enum values (an Int32Array, as a user might build it) */
class TypedPulse extends JsData {
  getSource(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource {
    return new SubscriptionDataSource('typed-pulse-does-not-exist.csv', SubscriptionTransportMedium.LocalFile, FileFormat.Csv);
  }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    return null!;
  }
  supportedResolutions(): ManagedList<Resolution> {
    return new Int32Array([Resolution.Minute, Resolution.Hour]) as unknown as ManagedList<Resolution>;
  }
}

export class InteropEdgesAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private readonly lines: string[] = [];
  private abandoned = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const security = this.securities.get(this.spy);
    const attempt = (label: string, fn: () => unknown) => {
      try {
        this.lines.push(`${label}: ${String(fn())}`);
      } catch (e: any) {
        this.lines.push(`${label}: threw ${String(e?.message ?? e).split('\n')[0]}`);
      }
    };
    attempt('security[""]', () => (security as any)['']);
    attempt('symbol.equals("SPY")', () => this.spy.equals('SPY'));
    attempt('symbol.equals("spy")', () => this.spy.equals('spy'));
    // round 114: equal symbols are one proxy. LEAN builds equal Symbol instances in many places (Symbol.Create, the rows of a
    // universe, a history request); a strategy compares them with === and keys a Map by them, and the two proxies that two
    // equal instances used to get made both read false with no line about it
    attempt('created symbol === subscribed symbol', () => QCSymbol.create('SPY', SecurityType.Equity, Market.USA) === this.spy);
    attempt('Map keyed by a symbol finds an equal one', () => new Map([[this.spy, 'hit']]).get(QCSymbol.create('SPY', SecurityType.Equity, Market.USA)) ?? 'miss');
    attempt('Set of symbols has an equal one', () => new Set([this.spy]).has(QCSymbol.create('SPY', SecurityType.Equity, Market.USA)));
    attempt('another security is another proxy', () => QCSymbol.create('IBM', SecurityType.Equity, Market.USA) === this.spy);
    // the constructor path returns the interned handle too: a second proxy for it would release the handle under the first
    attempt('constructed symbol === subscribed symbol', () => new QCSymbol(SecurityIdentifier.parse(this.spy.id.toString()), 'SPY') === this.spy);
    attempt('the subscribed symbol still reads after the constructor', () => { const s = new QCSymbol(SecurityIdentifier.parse(this.spy.id.toString()), 'SPY'); return `${s.value}/${this.spy.value}/${this.securities.get(this.spy).symbol === this.spy}`; });
    // round 115: the proxies a later wrap() hands out (bar.symbol, orderEvent.symbol) are the strategy's own after a construction too
    attempt('created symbol === subscribed symbol after a construction', () => QCSymbol.create('SPY', SecurityType.Equity, Market.USA) === this.spy);
    attempt('the security\'s symbol === subscribed symbol after a construction', () => this.securities.get(this.spy).symbol === this.spy);
    attempt('Lean.type(System.Linq.Enumerable)', () => (Lean as any).type('System.Linq.Enumerable')?.fullName ?? 'null');
    attempt('Lean.type(List`1)', () => (Lean as any).type('System.Collections.Generic.List`1')?.fullName ?? 'null');
    // a bare LINQ iterator (MapFile.ToCsvLines is `_data.Select(...)`) iterated twice: .NET's iterators return themselves from the
    // first GetEnumerator(), and the bridge used to register that enumerator under the enumerable's own handle and release it at
    // the end of the first pass ("Invalid or released object handle" on the second, or another object under the proxy)
    attempt('bare LINQ enumerable iterated twice', () => {
      const lines = new MapFile('spy', [new MapFileRow(new Date(Date.UTC(2013, 9, 7)), 'SPY', 'Q'), new MapFileRow(new Date(Date.UTC(2050, 11, 31)), 'SPY', 'Q')]).toCsvLines();
      const first = [...lines].length;
      const second = [...lines].length;
      return `${first},${second},${String(this.securities.get(this.spy).exchange).length > 0 ? 'fresh handle ok' : '?'},${[...lines].length}`;
    });
    // a hook result that is an Int32Array must reach the engine as the numbers it holds, not be read as a tagged handle array
    attempt('addData with Int32Array supportedResolutions', () => this.addData(TypedPulse, 'TPULSE', Resolution.Minute).symbol.value);
    // lazy enumeration broken off: how many data points did the provider serve?
    const count = () => this.historyProvider.dataPointCount;
    const before = count();
    let seen = 0;
    for (const bar of this.history(this.spy, 1000, Resolution.Minute)) {
      if (++seen === 100) break;
    }
    const afterBreak = count();
    for (const bar of this.history(this.spy, 1000, Resolution.Minute)) seen++;
    const afterFull = count();
    this.lines.push(`history break@100 served=${afterBreak - before} full served=${afterFull - afterBreak}`);
  }

  onData(data: Slice): void {
    // iterators taken by hand and dropped at once: the idiom `coll[Symbol.iterator]().next().value` for a first element
    if (this.abandoned < Number(process.env.QC_INTEROP_EDGES_ABANDON ?? 1000)) {
      for (let i = 0; i < 5; i++) {
        const iterator = this.securities.keys[Symbol.iterator]();
        iterator.next();
        this.abandoned++;
      }
    }
  }

  onEndOfAlgorithm(): void {
    this.lines.push(`abandoned iterators ${this.abandoned}`);
    fs.writeFileSync(process.env.QC_INTEROP_EDGES_OUT!, this.lines.join('\n'));
  }
}
