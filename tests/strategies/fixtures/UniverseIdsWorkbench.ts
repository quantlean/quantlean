// Universe selection answered with strings instead of Symbols (LEAN's SelectUniverseSymbolsFromID example): security
// identifiers as text ("AAPL R735QTJ8XC9X"), plain tickers, a mix, and Universe.unchanged; what reaches onSecuritiesChanged.
export class UniverseIdsWorkbench extends QCAlgorithm {
  private mode = 'ids';
  private added: string[] = [];
  private selections = 0;
  private lines: string[] = [];

  initialize(): void {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 3, 26);
    this.setCash(100000);
    this.mode = this.getParameter('mode', 'ids');
    this.universeSettings.resolution = Resolution.Daily;
    this.addUniverse((fundamental: Enumerable<Fundamental>) => {
      const rows = fundamental.toArray();
      if (rows.length === 0) { this.lines.push(`empty ${this.time.toISOString().slice(0, 10)}`); return []; } // the selection at the start date carries no rows yet
      this.selections++;
      const top = rows.sort((a, b) => b.dollarVolume - a.dollarVolume).slice(0, 3);
      if (this.selections === 1) this.lines.push(`first ${this.time.toISOString().slice(0, 10)} ${top.map((f) => `${f.symbol.value}=${f.symbol.id.toString()}`).join(',')}`);
      if (this.selections > 1) return Universe.Unchanged;
      if (this.mode === 'ids') return top.map((f) => f.symbol.id.toString()) as unknown as QCSymbol[];
      if (this.mode === 'tickers') return top.map((f) => f.symbol.value) as unknown as QCSymbol[];
      if (this.mode === 'mixed') return [top[0].symbol, top[1].symbol.id.toString(), top[2].symbol.value] as unknown as QCSymbol[];
      return top.map((f) => f.symbol);
    });
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    for (const s of changes.addedSecurities) this.added.push(`${s.symbol.value}:${s.symbol.id.toString()}`);
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`line ${l}`);
    this.debug(`end mode=${this.mode} selections=${this.selections} added=${this.added.sort().join(',')}`);
  }
}
