// Plain JavaScript works too: the LEAN API is global, the entry file may be main.js (or .mjs/.cjs; `quantlean backtest
// ./main.js` also works). JSDoc gives editors the types from quantlean/types/globals.
/** @typedef {import('quantlean/types/globals')} Globals */

export class PlainJavaScript extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Hour).symbol;
    this.momentum = this.momp(this.spy, 3, Resolution.Hour);
  }

  /** @param {Slice} data */
  onData(data) {
    if (!this.momentum.isReady) return;
    if (!this.portfolio.invested && this.momentum.current.value > 0) this.setHoldings(this.spy, 1);
    else if (this.portfolio.invested && this.momentum.current.value < 0) this.liquidate(this.spy);
  }

  onEndOfAlgorithm() {
    this.debug(`javascript end: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} orders=${this.transactions.ordersCount}`);
  }
}
