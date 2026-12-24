// Port of Algorithm.Python/ConsolidateDifferentTickTypesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConsolidateDifferentTickTypesRegressionAlgorithm.cs.

export class ConsolidateDifferentTickTypesRegressionAlgorithm extends QCAlgorithm {
  declare _consolidationCount: any;
  declare _thereIsAtLeastOneQuoteBar: any;
  declare _thereIsAtLeastOneTradeBar: any;
  declare thereIsAtLeastOneQuoteTick: any;
  declare thereIsAtLeastOneTradeTick: any;

  initialize() {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2013, 10, 7);
    this.setCash(1000000);
    const equity = this.addEquity("SPY", Resolution.Tick, Market.USA);
    const quoteConsolidator = this.consolidate(equity.symbol, Resolution.Tick, TickType.Quote, (tick: any) => this.onQuoteTick(tick));
    this.thereIsAtLeastOneQuoteTick = false;
    const tradeConsolidator = this.consolidate(equity.symbol, Resolution.Tick, TickType.Trade, (tick: any) => this.onTradeTick(tick));
    this.thereIsAtLeastOneTradeTick = false;
    // Tick consolidators with max count
    this.consolidate(TradeBar, equity.symbol, 10, TickType.Trade, (tradeBar: any) => this.onTradeTickMaxCount(tradeBar));
    this._thereIsAtLeastOneTradeBar = false;
    this.consolidate(QuoteBar, equity.symbol, 10, TickType.Quote, (quoteBar: any) => this.onQuoteTickMaxCount(quoteBar));
    this._thereIsAtLeastOneQuoteBar = false;
    this._consolidationCount = 0;
  }

  onTradeTickMaxCount(tradeBar: any): void {
    this._thereIsAtLeastOneTradeBar = true;
    if (tradeBar.constructor !== TradeBar) {
      throw Object.assign(new Error(`The type of the bar should be Trade, but was ${tradeBar.constructor}`), { name: "AssertionError" });
    }
  }

  onQuoteTickMaxCount(quoteBar: any): void {
    this._thereIsAtLeastOneQuoteBar = true;
    if (quoteBar.constructor !== QuoteBar) {
      throw Object.assign(new Error(`The type of the bar should be Quote, but was ${quoteBar.constructor}`), { name: "AssertionError" });
    }
    this._consolidationCount += 1;
    // Let's shortcut to reduce regression test duration: algorithms using tick data are too long
    if (this._consolidationCount >= 1000) {
      this.quit();
    }
  }

  onQuoteTick(tick: any): void {
    this.thereIsAtLeastOneQuoteTick = true;
    if (tick.tickType !== TickType.Quote) {
      throw Object.assign(new Error(`The type of the tick should be Quote, but was ${tick.tickType}`), { name: "AssertionError" });
    }
  }

  onTradeTick(tick: any): void {
    this.thereIsAtLeastOneTradeTick = true;
    if (tick.tickType !== TickType.Trade) {
      throw Object.assign(new Error(`The type of the tick should be Trade, but was ${tick.tickType}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (!this.thereIsAtLeastOneQuoteTick) {
      throw Object.assign(new Error(`There should have been at least one tick in OnQuoteTick() method, but there wasn't`), { name: "AssertionError" });
    }
    if (!this.thereIsAtLeastOneTradeTick) {
      throw Object.assign(new Error(`There should have been at least one tick in OnTradeTick() method, but there wasn't`), { name: "AssertionError" });
    }
    if (!this._thereIsAtLeastOneTradeBar) {
      throw Object.assign(new Error("There should have been at least one bar in OnTradeTickMaxCount() method, but there wasn't"), { name: "AssertionError" });
    }
    if (!this._thereIsAtLeastOneQuoteBar) {
      throw Object.assign(new Error("There should have been at least one bar in OnQuoteTickMaxCount() method, but there wasn't"), { name: "AssertionError" });
    }
  }
}
