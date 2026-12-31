// The Interop entry points at their edges: a dynamic member with an empty name, lazy enumeration broken off early against the
// history provider's data point count, a Symbol against a ticker in another case, type lookup by full name, and iterators
// taken by hand and dropped (their managed enumerators must go with the sweep, not stay for the run).
import * as fs from 'node:fs';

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
    attempt('Lean.type(System.Linq.Enumerable)', () => (Lean as any).type('System.Linq.Enumerable')?.fullName ?? 'null');
    attempt('Lean.type(List`1)', () => (Lean as any).type('System.Collections.Generic.List`1')?.fullName ?? 'null');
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
