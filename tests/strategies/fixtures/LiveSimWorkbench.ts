// A user-style strategy on a JavaScript brokerage streaming BTCUSD ticks on the real clock (the simulated exchange of
// tests/live): warm-up by time span with no history available, a tick consolidator feeding an indicator, a scheduled
// event every two seconds, history() in a live deployment, orders from the consolidated bars, the hooks. The exchange stops
// the deployment after a few seconds; the test reads what happened.
export class LiveSimWorkbench extends QCAlgorithm {
  private btc!: QCSymbol;
  private _ema!: ExponentialMovingAverage;
  private consolidated = 0;
  private ticks = 0;
  private scheduled = 0;
  private warmupFinishedAt = '';
  private firstTickAt = '';
  private ordered = false;
  private notes: string[] = [];

  initialize(): void {
    this.setCash(100000);
    this.btc = this.addCrypto('BTCUSD', Resolution.Tick, Market.Coinbase).symbol;
    this.setWarmUp(TimeSpan.fromMinutes(5));
    const consolidator = new TickConsolidator(20);
    this._ema = new ExponentialMovingAverage('ema', 3);
    consolidator.dataConsolidated.add((_s: unknown, bar: TradeBar) => { this.consolidated++; this._ema.update(bar.endTime, bar.close); });
    this.subscriptionManager.addConsolidator(this.btc, consolidator);
    this.schedule.on(this.dateRules.everyDay(), this.timeRules.every(TimeSpan.fromSeconds(2)), () => { this.scheduled++; });
    const history = this.history(this.btc, 10, Resolution.Minute).toArray();
    this.notes.push(`init liveMode=${this.liveMode} isWarmingUp=${this.isWarmingUp} history=${history.length} startDate=${this.startDate.toISOString().slice(0, 10)} utcNowYear=${this.utcTime.getUTCFullYear()}`);
  }

  onData(data: Slice): void {
    if (!data.ticks.containsKey(this.btc)) return;
    this.ticks += data.ticks.get(this.btc).count;
    if (this.isWarmingUp) return;
    if (!this.firstTickAt) this.firstTickAt = this.utcTime.toISOString();
    if (!this.ordered && this._ema.isReady) {
      this.ordered = true;
      this.marketOrder(this.btc, 0.1, false, 'from the consolidated bars');
    }
  }

  onWarmupFinished(): void { this.warmupFinishedAt = this.utcTime.toISOString(); }
  onOrderEvent(orderEvent: OrderEvent): void { this.notes.push(`order ${orderEvent.orderId} ${OrderStatus[orderEvent.status]} ${orderEvent.fillQuantity}`); }
  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void { this.notes.push(`message ${BrokerageMessageType[messageEvent.type]}:${messageEvent.code}`); }

  onEndOfAlgorithm(): void {
    for (const n of this.notes) this.debug(n);
    this.debug(`end ticks=${this.ticks} consolidated=${this.consolidated} emaReady=${this._ema.isReady} scheduled=${this.scheduled} warmupFinished=${this.warmupFinishedAt !== ''} firstTickAfterWarmup=${this.firstTickAt !== ''} ordered=${this.ordered} invested=${this.portfolio.invested}`);
  }
}
