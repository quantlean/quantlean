// A ticker change through a position (NWSA became FOXA on 2013-07-01): the symbol-changed event, the security's symbol
// value before and after, the holding that stays, string lookups by both tickers. 2013-06-27 .. 2013-07-02.
export class SymbolChangeWorkbench extends QCAlgorithm {
  private nwsa!: QCSymbol;
  private changes: string[] = [];
  private tickers: string[] = [];
  private bought = false;

  initialize(): void {
    this.setStartDate(2013, 6, 27);
    this.setEndDate(2013, 7, 2);
    this.setCash(100000);
    const security = this.addEquity('NWSA', Resolution.Minute);
    this.nwsa = security.symbol;
    this.debug(`start symbol=${this.nwsa.value} id=${this.nwsa.id} permtick=${this.nwsa.id.symbol} securityTicker=${security.symbol.value}`);
  }

  onData(data: Slice): void {
    for (const kvp of data.symbolChangedEvents) {
      const e = kvp.value;
      this.changes.push(`${this.time.toISOString().slice(0, 10)} ${e.oldSymbol}->${e.newSymbol} key=${kvp.key.value} holding=${this.portfolio.get(this.nwsa).quantity}`);
    }
    if (!data.bars.containsKey(this.nwsa)) return;
    const day = this.time.toISOString().slice(0, 10);
    const ticker = `${day}:${this.securities.get(this.nwsa).symbol.value}:${data.bars.get(this.nwsa).symbol.value}`;
    if (this.tickers[this.tickers.length - 1] !== ticker) this.tickers.push(ticker);
    if (!this.bought && this.time.getUTCHours() === 10) {
      this.bought = true;
      this.marketOrder(this.nwsa, 100, false, 'before the rename');
    }
  }

  onSymbolChangedEvents(symbolsChanged: SymbolChangedEvents): void {
    for (const kvp of symbolsChanged) this.changes.push(`hook ${kvp.value.oldSymbol}->${kvp.value.newSymbol}`);
  }

  onEndOfAlgorithm(): void {
    const byOld = this.securities.containsKey('NWSA');
    const byNew = this.securities.containsKey('FOXA');
    const h = this.portfolio.get(this.nwsa);
    this.debug(`end changes=${this.changes.join(' | ')} tickers=${this.tickers.join(' ')} byOld=${byOld} byNew=${byNew} qty=${h.quantity} symbolNow=${this.nwsa.value} securityNow=${this.securities.get(this.nwsa).symbol.value} orders=${this.transactions.ordersCount}`);
  }
}
