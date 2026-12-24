// Port of Algorithm.Python/CorrectConsolidatedBarTypeForTickTypesAlgorithm.py
export class CorrectConsolidatedBarTypeForTickTypesAlgorithm extends QCAlgorithm {
  private quoteTickConsolidationHandlerCalled = false;
  private tradeTickConsolidationHandlerCalled = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);

    const symbol = this.addEquity('SPY', Resolution.Tick).symbol;

    this.consolidate(symbol, TimeSpan.fromMinutes(1), TickType.Quote, (bar: QuoteBar) => this.quoteTickConsolidationHandler(bar));
    this.consolidate(symbol, TimeSpan.fromMinutes(1), TickType.Trade, (bar: TradeBar) => this.tradeTickConsolidationHandler(bar));
  }

  onData(slice: Slice): void {
    if (this.time.getUTCHours() > 9) {
      this.quit('Early quit to save time');
    }
  }

  onEndOfAlgorithm(): void {
    if (!this.quoteTickConsolidationHandlerCalled) throw new Error('quote_tick_consolidation_handler was not called');
    if (!this.tradeTickConsolidationHandlerCalled) throw new Error('trade_tick_consolidation_handler was not called');
  }

  private quoteTickConsolidationHandler(consolidatedBar: QuoteBar): void {
    if (!(consolidatedBar instanceof QuoteBar)) {
      throw new Error(`Expected the consolidated bar to be of type QuoteBar but was ${(consolidatedBar as object).constructor.name}`);
    }
    this.quoteTickConsolidationHandlerCalled = true;
  }

  private tradeTickConsolidationHandler(consolidatedBar: TradeBar): void {
    if (!(consolidatedBar instanceof TradeBar)) {
      throw new Error(`Expected the consolidated bar to be of type TradeBar but was ${(consolidatedBar as object).constructor.name}`);
    }
    this.tradeTickConsolidationHandlerCalled = true;
  }
}
