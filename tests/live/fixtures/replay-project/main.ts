// Parity fixture: the same strategy runs as a backtest (2013-10-07..11) and as a live replay with the PaperBrokerage.
// Raw normalization because live equity data is never price adjusted (LiveTradingDataFeed.PricesShouldBeScaled).
export class ReplayParity extends QCAlgorithm {
  private spy!: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 0, false, DataNormalizationMode.Raw).symbol;
    // fires by the engine clock: data time in the backtest, the manual clock of the replay in live mode
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(10, 0), () => {
      this.debug(`Scheduled ${this.time.toISOString()} price=${this.securities.get(this.spy).price}`);
      if (this.portfolio.get(this.spy).quantity >= 50) this.marketOrder(this.spy, -50);
    });
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.at(15, 30), () => {
      const price = this.securities.get(this.spy).price;
      this.limitOrder(this.spy, 10, Math.round(price * 0.999 * 100) / 100); // fills on a later bar (or never)
    });
  }

  onData(data: Slice): void {
    if (!this.portfolio.invested) {
      this.setHoldings(this.spy, 0.5);
      this.debug(`Purchased ${this.time.toISOString()}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(`Fill ${orderEvent.orderId} ${orderEvent.utcTime.toISOString()} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount}`);
    }
  }

  onEndOfAlgorithm(): void {
    this.debug(`End ${this.time.toISOString()} equity=${this.portfolio.totalPortfolioValue} cash=${this.portfolio.cash} fees=${this.portfolio.totalFees} qty=${this.portfolio.get(this.spy).quantity}`);
  }
}
