// Forex data is quote bars (bid and ask OHLC). The strategy trades EURUSD on a Bollinger band of the mid price with the
// leverage of the Oanda brokerage model; generated minute data (see README).
export class ForexBands extends QCAlgorithm {
  private pair!: QCSymbol;
  private bands!: BollingerBands;

  initialize(): void {
    this.setStartDate(2024, 1, 3);
    this.setEndDate(2024, 1, 31);
    this.setCash(25000);
    this.setBrokerageModel(BrokerageName.OandaBrokerage, AccountType.Margin);
    const forex = this.addForex('EURUSD', Resolution.Minute, Market.Oanda);
    forex.setLeverage(20);
    this.pair = forex.symbol;
    this.bands = this.bb(this.pair, 60, 2, MovingAverageType.Simple, Resolution.Minute);
    this.setWarmUp(60, Resolution.Minute);
  }

  onData(data: Slice): void {
    if (this.isWarmingUp || !this.bands.isReady) return;
    const quote = data.quoteBars.get(this.pair);
    if (!quote) return;
    const mid = quote.close; // (bid.close + ask.close) / 2
    const holding = this.portfolio.get(this.pair);
    if (!holding.invested) {
      if (mid < this.bands.lowerBand.current.value) this.setHoldings(this.pair, 2);   // long 2x the equity
      else if (mid > this.bands.upperBand.current.value) this.setHoldings(this.pair, -2);
    } else if ((holding.isLong && mid > this.bands.middleBand.current.value) || (holding.isShort && mid < this.bands.middleBand.current.value)) {
      this.liquidate(this.pair);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`forex end: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} orders=${this.transactions.ordersCount} lot=${this.securities.get(this.pair).symbolProperties.lotSize}`);
  }
}
