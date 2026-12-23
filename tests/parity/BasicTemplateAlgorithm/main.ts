// Port of Algorithm.Python/BasicTemplateAlgorithm.py — expected statistics from Algorithm.CSharp/BasicTemplateAlgorithm.cs
export class BasicTemplateAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. */
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.debug(`numpy test >>> print numpy.pi: ${Math.PI}`);
  }

  /** OnData event is the primary entry point for your algorithm. Each new data point will be pumped in here. */
  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings('SPY', 1);
      this.debug(`Purchased Stock ${this.spy} at ${data.get(this.spy).close}`);
    }
  }
}
