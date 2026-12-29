// A strategy that prints its summary in onEndOfAlgorithm and then fails there: the lines printed before the failure must
// reach the log, and the runtime error must carry the JS message. A parameter moves the failure to onData's last bar.
export class EndErrorWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }
  onData(slice: Slice): void {
    if (slice.bars.containsKey(this.spy)) this.bars++;
    if (this.getParameter('where', 'end') === 'data' && this.bars === 390) { this.debug('last bar reached'); this.log('log before the failure in onData'); throw new Error('failure in onData at the last bar'); }
  }
  onEndOfAlgorithm(): void {
    this.debug(`summary bars=${this.bars}`);
    this.log('log line before the failure');
    this.error('error line before the failure');
    throw new Error('failure in onEndOfAlgorithm');
  }
}
