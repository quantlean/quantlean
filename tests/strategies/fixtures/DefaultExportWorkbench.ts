// A strategy exported as the module's default export (no named export), the other common way to write the entry file.
export default class DefaultExportWorkbench extends QCAlgorithm {
  private bars = 0;
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.addEquity('SPY', Resolution.Hour);
  }
  onData(data: Slice): void { this.bars += data.bars.count; }
  onEndOfAlgorithm(): void { this.debug(`end bars=${this.bars} class=${this.constructor.name}`); }
}
