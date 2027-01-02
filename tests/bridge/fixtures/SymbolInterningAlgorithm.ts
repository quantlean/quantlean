// Equal Symbols are one handle since #56 (ObjectRegistry interns a Symbol by identifier and ticker). A proxy constructed from
// JavaScript (`new QCSymbol(id, 'SPY')`) for a Symbol equal to one a proxy already holds must be that proxy: two proxies on one
// handle let the sweep release the handle when the short-lived one is dropped, and the long-lived one (a field of the
// strategy) then read "Invalid or released object handle" (the TypeScript port of AllShortableSymbolsCoarseSelection on main).
import * as fs from 'node:fs';

export class SymbolInterningAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private created!: QCSymbol;
  private steps = 0;
  private lines: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.created = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
    const constructed = new QCSymbol(SecurityIdentifier.generateEquity('SPY', Market.USA), 'SPY');
    this.lines.push(`same proxy: create=${this.created === this.spy} constructed=${constructed === this.spy} equals=${constructed.equals(this.spy)}`);
    // many short-lived equal symbols, constructed and created, dropped at once: every one of them must be the one proxy, never a
    // second proxy on the same handle (the proxies created make the sweep run between the steps)
    let distinct = 0;
    for (let i = 0; i < 3000; i++) {
      const a = new QCSymbol(SecurityIdentifier.generateEquity('SPY', Market.USA), 'SPY');
      const b = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
      if (a !== this.spy || b !== this.spy) distinct++;
    }
    this.lines.push(`distinct proxies among 6000 equal symbols: ${distinct}`);
  }

  onData(data: Slice): void {
    this.steps++;
    // the long-lived proxies must stay valid after the sweeps between the steps
    const value = `${this.spy.value}/${this.created.value}/${this.securities.get(this.spy).symbol.value}`;
    if (value !== 'SPY/SPY/SPY') throw new Error(`unexpected ${value}`);
  }

  onEndOfAlgorithm(): void {
    this.lines.push(`end steps=${this.steps} spy=${this.spy.value} created=${this.created.value} same=${this.created === this.spy}`);
    fs.writeFileSync(process.env.QC_SYMBOL_INTERNING_OUT!, this.lines.join('\n'));
  }
}
