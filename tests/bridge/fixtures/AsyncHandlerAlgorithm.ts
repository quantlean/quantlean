// Not a regression port: handlers declared async return promises the synchronous engine cannot wait for; the bridge must
// say so clearly instead of letting a rejection kill the worker without a message (error-site: 'onData' rejects, 'none'
// resolves)
export class AsyncHandlerAlgorithm extends QCAlgorithm {
  private spy!: QCSymbol;
  private calls = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  async onData(data: Slice): Promise<void> {
    this.calls++;
    if (this.getParameter('error-site', 'none') === 'onData') throw new Error('rejected from async onData');
    await Promise.resolve();
    if (!this.portfolio.invested) this.setHoldings(this.spy, 0.5);
  }

  onEndOfAlgorithm(): void {
    this.debug(`calls=${this.calls} invested=${this.portfolio.invested}`);
  }
}
