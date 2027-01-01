// Phase 8 fixture: trades BTCUSD ticks streamed by the simulated exchange brokerage (modules/sim.brokerage.ts) on the real
// clock. Logs what the test checks: tick latency, the order life cycle through brokerage events, disconnect/reconnect.
export class SimLive extends QCAlgorithm {
  private btc!: QCSymbol;
  private latencies: number[] = [];
  private placed = false;
  private limitId = 0;
  private limitStage = 0;
  private commandsSeen = 0;
  private scheduled = 0;
  private bars: string[] = [];
  private quoteBars = 0;

  initialize(): void {
    this.setCash(100000);
    // the resolution parameter (Tick by default) puts LEAN's live aggregation on the real clock between the ticks and the strategy
    const resolution = this.getParameter('resolution', 'Tick') === 'Second' ? Resolution.Second : Resolution.Tick;
    this.btc = this.addCrypto('BTCUSD', resolution, Market.Coinbase).symbol;
    // `schedule=1`: an event every second of the real clock, fired by the host's step between the slices (NodeLiveRealTimeHandler.Tick)
    if (this.getParameter('schedule', '0') === '1') {
      this.schedule.on(this.dateRules.everyDay(), this.timeRules.every(TimeSpan.fromSeconds(1)), () => { this.scheduled++; });
    }
    this.debug(`Init ${this.btc.id} ${this.brokerageModel.constructor.name}`);
  }

  onData(data: Slice): void {
    if (data.bars.containsKey(this.btc)) {
      const bar = data.bars.get(this.btc);
      this.bars.push(`${bar.endTime.toISOString().slice(11, 19)}:${(bar.endTime.getTime() - bar.time.getTime()) / 1000}s:${bar.volume}:${bar.low <= bar.close && bar.close <= bar.high}`);
    }
    if (data.quoteBars.containsKey(this.btc)) this.quoteBars++;
    const ticks = data.ticks.get(this.btc);
    if (!ticks && !data.bars.containsKey(this.btc)) return;
    const now = Date.now();
    for (const tick of ticks ?? []) {
      if (tick.tickType === TickType.Trade) this.latencies.push(now - tick.endTime.getTime());
    }
    const price = this.securities.get(this.btc).price;
    if (!this.placed && price > 0 && (this.latencies.length >= 3 || this.bars.length >= 3)) {
      this.placed = true;
      this.marketOrder(this.btc, 0.5, false, 'first');
      // `notify=1`: one notification of every kind; live, LEAN's result handler hands them to the messaging handler, which
      // the host receives as Notification packets
      if (this.getParameter('notify', '0') === '1') {
        this.debug(`notify email=${this.notify.email('ops@example.com', 'sim started', 'first order placed', 'data-1', { 'X-Run': 'sim' })} sms=${this.notify.sms('+15550100', 'first order placed')} web=${this.notify.web('https://hooks.example.com/sim', { placed: true, qty: 0.5 }, { Authorization: 'Bearer t' })} telegram=${this.notify.telegram('chat-1', 'first order placed', 'bot-token')} ftp=${this.notify.ftp('ftp.example.com', 'user', 'secret', 'runs/sim.txt', 'first order placed', 2121)}`);
      }
    }
    if (this.placed && this.limitStage === 0 && this.portfolio.get(this.btc).quantity >= 0.5 && price > 0) {
      this.limitStage = 1;
      const ticket = this.limitOrder(this.btc, 0.1, Math.round(price * 0.5 * 100) / 100, false, 'low');
      this.limitId = ticket.orderId;
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.debug(`OrderEvent ${orderEvent.orderId} ${OrderStatus[orderEvent.status] ?? orderEvent.status} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount} ${orderEvent.message}`);
    if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.Submitted && this.limitStage === 1) {
      this.limitStage = 2;
      const ticket = this.transactions.getOrderTicket(this.limitId);
      const fields = new UpdateOrderFields();
      fields.quantity = 0.2;
      fields.tag = 'low-updated';
      ticket.update(fields);
    } else if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.UpdateSubmitted && this.limitStage === 2) {
      this.limitStage = 3;
      this.transactions.getOrderTicket(this.limitId).cancel();
    } else if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.Canceled) {
      this.limitStage = 4;
    }
  }

  onBrokerageDisconnect(): void {
    this.debug(`BrokerageDisconnect ${this.utcTime.toISOString()}`);
  }

  onBrokerageReconnect(): void {
    this.debug(`BrokerageReconnect ${this.utcTime.toISOString()}`);
  }

  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void {
    this.debug(`BrokerageMessage ${BrokerageMessageType[messageEvent.type] ?? messageEvent.type} ${messageEvent.code} ${messageEvent.message}`);
  }

  onCommand(data: any): boolean | null {
    this.commandsSeen++;
    this.debug(`Command ${JSON.stringify(data)}`);
    return true;
  }

  onEndOfAlgorithm(): void {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : -1;
    const max = sorted.length ? sorted[sorted.length - 1] : -1;
    this.debug(`Latency count=${sorted.length} median=${median} max=${max}`);
    if (this.bars.length) this.debug(`Bars count=${this.bars.length} quoteBars=${this.quoteBars} ${this.bars.join(' ')}`);
    this.debug(`End qty=${this.portfolio.get(this.btc).quantity} cash=${this.portfolio.cashBook.get('USD').amount} fees=${this.portfolio.totalFees} limitStage=${this.limitStage} commands=${this.commandsSeen} scheduled=${this.scheduled}`);
  }
}
