// An optimization whose parameter `hang` makes one backtest loop forever (hang=1): the optimizer must still finish, counting
// that backtest as failed, once the host's step limit ends it.
export class HangOpt extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    if (++this.bars === 5 && this.getParameter('hang', '0') === '1') { for (;;) { /* never returns */ } }
    if (!this.portfolio.invested) this.setHoldings(this.spy, 0.5);
  }
}
