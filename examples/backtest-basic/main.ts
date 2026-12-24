// The LEAN API is global in every strategy file (like `from AlgorithmImports import *` in Python): no imports needed.
// Buys SPY with all the cash on the first bar and holds it until the end of the backtest.
export class BasicBuyAndHold extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7); // the sample data shipped by `quantlean init` covers 2013-10-07 .. 2013-10-11
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 1);
      this.debug(`Purchased SPY at ${data.bars.get(this.spy).close}`);
    }
  }

  onEndOfAlgorithm(): void {
    // debug() lines are echoed to the terminal; log() lines only go to backtests/<run>/<algorithm>-log.txt
    this.log(`Final equity: ${this.portfolio.totalPortfolioValue.toFixed(2)}`);
    this.debug(`Done: ${this.transactions.ordersCount} order(s)`);
  }
}
