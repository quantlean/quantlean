// After `quantlean data import` the imported ticker is ordinary LEAN data: ACME daily trade bars from a CSV, hourly bars from
// a JSON array and minute quote bars from a semicolon CSV with Unix seconds (see README and scripts/make-datasets.mjs).
export class ImportedData extends QCAlgorithm {
  private acme!: QCSymbol;
  private bars = 0;

  initialize(): void {
    this.setStartDate(2023, 1, 3);
    this.setEndDate(2023, 12, 29);
    this.setCash(100000);
    this.acme = this.addEquity('ACME', Resolution.Daily).symbol;
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.acme);
    if (!bar) return;
    this.bars++;
    if (!this.portfolio.invested) {
      this.setHoldings(this.acme, 1);
      this.debug(`first ACME bar ${bar.endTime.toISOString().slice(0, 10)} close=${bar.close}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`imported data: ${this.bars} daily bars of ACME, equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
  }
}
