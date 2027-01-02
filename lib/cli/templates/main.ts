// The LEAN API is available globally (like `from AlgorithmImports import *` in Python): no imports needed.
export class CLASS_NAME extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7); // set start date
    this.setEndDate(2013, 10, 11); // set end date
    this.setCash(100000); // set strategy cash
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  /**
   * onData is the primary entry point for your algorithm: each new data point is piped into it.
   * Times (this.time, bar.endTime) are Dates holding the exchange clock; the engine runs on UTC, so getHours() and
   * getUTCHours() agree and new Date(2013, 9, 8, 9, 30) is 09:30 of the exchange, whatever this machine's time zone.
   */
  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 1);
      this.debug('Purchased Stock');
    }
  }
}
