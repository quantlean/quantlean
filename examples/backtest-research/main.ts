// The strategy of the project; `research.ts` next to it explores the same data with a QuantBook.
export class Researched extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Daily).symbol;
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) this.setHoldings(this.spy, 1);
  }
}
