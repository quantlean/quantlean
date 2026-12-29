// Every candlestick pattern of QCAlgorithm.CandlestickPatterns that the API manifest lists (doji, engulfing, three black
// crows, ...), created through the bridge on the minute subscription, one more with a penetration factor where the pattern
// takes one, one with an explicit resolution and a selector; after two days each is ready, its value is -1, 0 or 1 (Hikkake
// confirms with -2 or 2), and the
// count of non-zero signals per pattern is printed. One pattern is also warmed up through warmUpIndicator.
import manifest from '../../../api-manifest.json';

type Param = { name: string; type: { n: string; a?: { n: string }[] }; optional?: boolean };
type Method = { name: string; params: Param[]; returns?: { n: string } };
type ManifestType = { fullName: string; name: string; kind: string; methods: Method[] };
const patternsType = (manifest as { types: ManifestType[] }).types.find((t) => t.fullName === 'QuantConnect.Algorithm.CandlestickPatterns')!;
const lowerFirst = (s: string) => s[0].toLowerCase() + s.slice(1);

export class CandlestickSweepWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private created: { name: string; indicator: IndicatorBase; signals: number; args: string }[] = [];
  private failed: string[] = [];
  private warmed = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const patterns = this.candlestickPatterns as unknown as Record<string, (...a: unknown[]) => IndicatorBase>;
    const names = [...new Set(patternsType.methods.map((m) => m.name))].sort();
    const only = new RegExp(this.getParameter('only', '.'));
    for (const name of names) {
      if (!only.test(name)) continue;
      const overloads = patternsType.methods.filter((m) => m.name === name);
      const withPenetration = overloads.find((o) => o.params.some((p) => p.type.n === 'System.Decimal'));
      const make = (args: unknown[], label: string) => {
        try {
          const method = patterns[lowerFirst(name)];
          if (typeof method !== 'function') throw new TypeError(`${lowerFirst(name)} is not a function on candlestickPatterns`);
          const indicator = method.apply(this.candlestickPatterns, args);
          const entry = { name, indicator, signals: 0, args: label };
          indicator.updated.add((sender: object, point: IndicatorDataPoint) => { if (point.value !== 0) entry.signals++; });
          this.created.push(entry);
        } catch (e) { this.failed.push(`${name}(${label}): ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); }
      };
      make([this.spy], 'spy');
      if (withPenetration) make([this.spy, 0.5, Resolution.Minute], 'spy,0.5,minute');
      else if (name === 'Doji') make([this.spy, Resolution.Minute, (bar: IBaseData) => bar as TradeBar], 'spy,minute,selector');
    }
    // warm-up of a pattern indicator from history
    try {
      const doji = this.candlestickPatterns.doji(this.spy);
      this.warmUpIndicator(this.spy, doji, Resolution.Minute);
      this.warmed = `ready=${doji.isReady} samples=${doji.samples}`;
    } catch (e) { this.failed.push(`warmUp: ${String((e as Error).message).split('\n')[0].slice(0, 120)}`); }
  }

  onEndOfAlgorithm(): void {
    let ready = 0, valid = 0;
    const notReady: string[] = [], invalid: string[] = [], firing: string[] = [];
    for (const { name, indicator, signals, args } of this.created) {
      const v = indicator.current.value;
      if (indicator.isReady) ready++; else notReady.push(name);
      // a pattern signals -1, 0 or 1; Hikkake and its modified form confirm with -2 and 2
      if (Number.isInteger(v) && Math.abs(v) <= (/^Hikkake/.test(name) ? 2 : 1)) valid++; else invalid.push(`${name}=${v}`);
      if (signals > 0) firing.push(`${name}${args === 'spy' ? '' : '*'}:${signals}`);
    }
    for (const f of this.failed) this.debug(`failed ${f}`);
    this.debug(`notReady ${notReady.join(' ')}`);
    this.debug(`invalid ${invalid.join(' ')}`);
    this.debug(`firing ${firing.join(' ')}`);
    this.debug(`end patterns=${new Set(this.created.map((c) => c.name)).size} created=${this.created.length} failed=${this.failed.length} ready=${ready} valid=${valid} firing=${firing.length} samples=${this.created[0]?.indicator.samples} warmed=${this.warmed}`);
  }
}
