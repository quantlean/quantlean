// SMA trend strategy with the lookback as a project parameter: `quantlean optimize` sweeps `period` over the SPY sample data.
export class ParamSma extends QCAlgorithm {
  private spy!: QCSymbol;
  private sma!: SimpleMovingAverage;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    const period = parseInt(this.getParameter('period') ?? '30', 10);
    const exit = Number(this.getParameter('exit') ?? '0.001');
    this.sma = this.SMA(this.spy, period, Resolution.Minute);
    this.debug(`period=${period} exit=${exit}`);
    (this as any).exit = exit;
  }

  onData(data: Slice): void {
    if (!this.sma.isReady || !data.bars.containsKey(this.spy)) return;
    const price = data.bars.get(this.spy).close;
    const sma = this.sma.current.value;
    if (!this.portfolio.invested && price > sma * (1 + (this as any).exit)) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && price < sma * (1 - (this as any).exit)) this.liquidate(this.spy);
  }
}
