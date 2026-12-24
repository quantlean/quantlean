// schedule.on(dateRule, timeRule, callback) runs code at exchange times: after the open, before the close, every N minutes,
// on specific week days. Rules are evaluated against the exchange hours of the symbol.
export class ScheduledTrading extends QCAlgorithm {
  private spy!: QCSymbol;
  private fired: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;

    // buy 30 minutes after the open every trading day of SPY
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.afterMarketOpen(this.spy, 30), () => {
      this.setHoldings(this.spy, 0.8);
      this.fired.push(`open+30 ${this.time.toISOString()}`);
    });
    // flatten 15 minutes before the close
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.beforeMarketClose(this.spy, 15), () => {
      this.liquidate(this.spy);
      this.fired.push(`close-15 ${this.time.toISOString()}`);
    });
    // a fixed exchange time on selected week days
    this.schedule.on(this.dateRules.every(DayOfWeek.Tuesday, DayOfWeek.Thursday), this.timeRules.at(12, 0), () => {
      this.debug(`noon check ${this.time.toISOString()} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
    });
    // every two hours while the market is open
    this.schedule.on(this.dateRules.everyDay(this.spy), this.timeRules.every(TimeSpan.fromHours(2)), () => {
      if (this.securities.get(this.spy).exchange.exchangeOpen) this.plot('Clock', 'price', this.securities.get(this.spy).price);
    });
  }

  onEndOfDay(symbol: QCSymbol): void {
    this.debug(`end of day ${this.time.toISOString()} ${symbol.value} qty=${this.portfolio.get(symbol).quantity}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`scheduled events fired: ${this.fired.length}`);
    for (const f of this.fired) this.log(f);
  }
}
