// Strategies import npm packages installed in the project (quantlean library add PROJECT NAME) and local library folders
// added as file: dependencies, like any Node module.
import ms from 'ms';
import { pctChange, Streak } from 'trading-utils';

export class WithLibraries extends QCAlgorithm {
  private spy!: QCSymbol;
  private readonly streak = new Streak();
  private last = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.debug(`libraries: a trading day is ${ms('6.5h')} ms (ms package), streak util loaded (local library)`);
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    if (this.last) this.streak.push(pctChange(this.last, bar.close));
    this.last = bar.close;
    if (!this.portfolio.invested && this.streak.down >= 3) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && this.streak.up >= 2) this.liquidate(this.spy);
  }

  onEndOfAlgorithm(): void {
    this.debug(`libraries end: ${this.streak.count} moves, orders=${this.transactions.ordersCount}`);
  }
}
