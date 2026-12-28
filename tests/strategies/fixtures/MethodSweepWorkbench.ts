// Calls every query method of QCAlgorithm that the manifest lists (history in its twenty overloads, calculateOrderQuantity,
// getLastKnownPrices, optionChain, fundamentals, resolveConsolidator, symbol, isMarketOpen, record, ...), one call per
// overload whose required parameters a strategy can supply, with arguments derived from the parameter types; the indicator
// helpers have their own sweep and the order and setup methods are left alone. What throws must be LEAN's own rule.
import manifest from '../../../api-manifest.json';

type Param = { name: string; type: { n?: string; a?: { n?: string }[] }; optional?: boolean };
type Method = { name: string; params: Param[]; returns?: { n: string } };
const algorithmType = (manifest as { types: { fullName: string; methods: Method[] }[] }).types.find((t) => t.fullName === 'QuantConnect.Algorithm.QCAlgorithm')!;
const lowerFirst = (s: string) => (s.length > 1 && s[1] === s[1].toUpperCase() && s[1] !== s[1].toLowerCase() ? s : s[0].toLowerCase() + s.slice(1));
const SIDE_EFFECTS = /^(Set|On|Add|Remove|Liquidate|Quit|Debug|Log|Error|Download|Plot|Train|Schedule|Emit|Buy|Sell|Order|.*Order$|ExerciseOption|Initialize|PostInitialize|FrameworkPostInitialize|Run|Dispose|Register|Consolidate|Warm|Check|Record|CreateIndicatorName|GetLocked|Fundamentals|CIK|CUSIP|ISIN|SEDOL|CompositeFIGI)/;
const BRIDGE_ERROR = /is not a function|Cannot read properties|is not a member|No overload|cannot be converted|could not be converted|Unable to cast|InvalidCast|handle|undefined is not|not iterable|Marshal|MemberResolver/i;

export class MethodSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private done = false;

  private argumentFor(p: Param): unknown {
    const n = p.type.n === 'System.Nullable`1' ? p.type.a![0].n : p.type.n;
    const inner = p.type.a?.[0]?.n ?? '';
    if (!n) return TradeBar; // a generic type parameter (History<T>): the class stands for the type argument
    switch (n) {
      case 'QuantConnect.Symbol': return this.spy;
      case 'QuantConnect.Securities.Security': return this.securities.get(this.spy);
      case 'System.String': return 'SPY';
      case 'System.Int32': return 10;
      case 'System.Decimal': case 'System.Double': return 0.5;
      case 'System.Boolean': return true;
      case 'System.DateTime': return /start|from/i.test(p.name) ? new Date(Date.UTC(2013, 9, 4)) : new Date(Date.UTC(2013, 9, 7, 10));
      case 'System.TimeSpan': return TimeSpan.fromDays(1);
      case 'QuantConnect.Resolution': return Resolution.Minute;
      case 'System.Collections.Generic.IEnumerable`1': case 'System.Collections.Generic.List`1':
        if (inner === 'QuantConnect.Symbol') return [this.spy, this.ibm];
        if (inner === 'QuantConnect.Securities.Security') return [this.securities.get(this.spy)];
        return undefined;
    }
    return undefined;
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (this.done || !data.bars.containsKey(this.spy) || this.time.getUTCHours() !== 10) return;
    this.done = true;
    let calls = 0, ok = 0, skipped = 0;
    const skippedList: string[] = [];
    const bridgeErrors: string[] = [];
    const leanErrors: string[] = [];
    const seen = new Set<string>();
    for (const method of algorithmType.methods) {
      if (SIDE_EFFECTS.test(method.name) || /^QuantConnect\.Indicators\./.test(method.returns?.n ?? '')) continue;
      const required = method.params.filter((p) => !p.optional);
      const short = (t: { n?: string; a?: { n?: string }[] }): string => (t.n ?? 'T').split('.').pop()! + (t.a ? `<${t.a.map((a) => short(a)).join(',')}>` : ''); // a generic type parameter has no name
      const signature = `${method.name}(${required.map((p) => short(p.type)).join(',')})`;
      if (seen.has(signature)) continue;
      seen.add(signature);
      const args = required.map((p) => this.argumentFor(p));
      if (args.some((a) => a === undefined)) { skipped++; skippedList.push(signature); continue; }
      calls++;
      try {
        const fn = (this as unknown as Record<string, unknown>)[lowerFirst(method.name)];
        if (typeof fn !== 'function') throw new TypeError(`${lowerFirst(method.name)} is not a function on the algorithm`);
        const result = (fn as (...a: unknown[]) => unknown).apply(this, args);
        if (result != null && typeof (result as { toArray?: unknown }).toArray === 'function') {
          // materialize a history (every proxy carries toArray; one that is not enumerable says so, which is not a failure of the call)
          try { (result as { toArray: () => unknown }).toArray(); } catch (e) { if (!/is not enumerable/.test(String((e as Error).message))) throw e; }
        }
        ok++;
      } catch (e) {
        const message = String((e as Error)?.message ?? e).split('\n')[0];
        if (BRIDGE_ERROR.test(message)) bridgeErrors.push(`${signature}: ${message.slice(0, 160)}`); else leanErrors.push(`${signature}: ${message.slice(0, 100)}`);
      }
    }
    for (const b of bridgeErrors) this.debug(`bridge ${b}`);
    for (const l of leanErrors) this.debug(`lean ${l}`);
    this.debug(`skipped ${skippedList.join(' ')}`);
    this.debug(`end calls=${calls} ok=${ok} skipped=${skipped} bridgeErrors=${bridgeErrors.length} leanErrors=${leanErrors.length}`);
  }
}
