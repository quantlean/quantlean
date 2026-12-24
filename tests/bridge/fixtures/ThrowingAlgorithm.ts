// Not a regression port: throws a JS error in onData, the backtest must end with a runtime error
export class ThrowingAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.addEquity('SPY', Resolution.Minute);
  }

  onData(data: Slice): void {
    throw new Error('boom from onData');
  }
}
