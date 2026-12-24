// Runs unchanged as a backtest and as a paper deployment. In paper mode the data comes from modules/replay.data.ts (LEAN minute
// bars replayed on a manual clock) and the orders go to LEAN's PaperBrokerage. The strategy places no orders itself: the
// README drives it with `quantlean live ...` commands and the strategy reports what happens.
export class PaperDriven extends QCAlgorithm {
  private spy!: QCSymbol;
  private bars = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    // raw prices: live data is never adjusted, so the backtest matches the paper run
    this.spy = this.addEquity('SPY', Resolution.Minute, Market.USA, true, 0, false, DataNormalizationMode.Raw).symbol;
    this.debug(`Init live=${this.liveMode} holdings SPY=${this.portfolio.get(this.spy).quantity} cash=${this.portfolio.cash}`);
  }

  onData(data: Slice): void {
    this.bars++;
    if (this.bars % 100 === 0) this.debug(`${this.time.toISOString()} bar #${this.bars} SPY=${data.bars.get(this.spy)?.close}`);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.debug(`OrderEvent #${orderEvent.orderId} ${OrderStatus[orderEvent.status]} qty=${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} "${this.transactions.getOrderById(orderEvent.orderId).tag}"`);
  }

  onSecuritiesChanged(changes: SecurityChanges): void {
    this.debug(`SecuritiesChanged +${[...changes.addedSecurities].map((s) => s.symbol.value).join(',')} -${[...changes.removedSecurities].map((s) => s.symbol.value).join(',')}`);
  }

  /** payloads of `quantlean live command PROJECT --data JSON` that are not LEAN commands */
  onCommand(data: any): boolean | null {
    if (data?.action === 'status') {
      this.debug(`Command status: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} SPY=${this.portfolio.get(this.spy).quantity} open orders=${[...this.transactions.getOpenOrders()].length}`);
      return true;
    }
    this.debug(`Command unknown ${JSON.stringify(data)}`);
    return false;
  }

  onEndOfAlgorithm(): void {
    this.debug(`End ${this.time.toISOString()} bars=${this.bars} equity=${this.portfolio.totalPortfolioValue.toFixed(2)} SPY=${this.portfolio.get(this.spy).quantity} orders=${this.transactions.ordersCount}`);
  }
}
