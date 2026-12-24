// Trades BTCUSD ticks streamed by the simulated exchange (modules/sim.brokerage.ts): the brokerage both streams data and
// executes orders. Logs the order life cycle (submitted, filled, updated, cancelled), brokerage messages and disconnects.
export class SimLive extends QCAlgorithm {
  private btc!: QCSymbol;
  private ticks = 0;
  private placed = false;
  private limitId = 0;
  private limitStage = 0;

  initialize(): void {
    this.setCash(100000);
    this.btc = this.addCrypto('BTCUSD', Resolution.Tick, Market.Coinbase).symbol;
    this.debug(`Init ${this.btc.value} brokerage model ${this.brokerageModel.constructor.name}`);
  }

  onData(data: Slice): void {
    if (!data.ticks.containsKey(this.btc)) return;
    this.ticks += data.ticks.get(this.btc).count;
    const price = this.securities.get(this.btc).price;
    if (!this.placed && price > 0 && this.ticks >= 3) {
      this.placed = true;
      this.marketOrder(this.btc, 0.5, false, 'first');
    }
    if (this.placed && this.limitStage === 0 && this.portfolio.get(this.btc).quantity >= 0.5 && price > 0) {
      this.limitStage = 1;
      const ticket = this.limitOrder(this.btc, 0.1, Math.round(price * 0.5 * 100) / 100, false, 'low');
      this.limitId = ticket.orderId;
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.debug(`OrderEvent #${orderEvent.orderId} ${OrderStatus[orderEvent.status]} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount} ${orderEvent.message}`);
    if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.Submitted && this.limitStage === 1) {
      this.limitStage = 2;
      const fields = new UpdateOrderFields();
      fields.quantity = 0.2;
      fields.tag = 'low-updated';
      this.transactions.getOrderTicket(this.limitId).update(fields);
    } else if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.UpdateSubmitted && this.limitStage === 2) {
      this.limitStage = 3;
      this.transactions.getOrderTicket(this.limitId).cancel();
    } else if (orderEvent.orderId === this.limitId && orderEvent.status === OrderStatus.Canceled) {
      this.limitStage = 4;
    }
  }

  onBrokerageDisconnect(): void { this.debug(`BrokerageDisconnect ${this.utcTime.toISOString()}`); }
  onBrokerageReconnect(): void { this.debug(`BrokerageReconnect ${this.utcTime.toISOString()}`); }
  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void { this.debug(`BrokerageMessage ${BrokerageMessageType[messageEvent.type]} ${messageEvent.code} ${messageEvent.message}`); }

  onEndOfAlgorithm(): void {
    this.debug(`End ticks=${this.ticks} qty=${this.portfolio.get(this.btc).quantity} cash=${this.portfolio.cashBook.get('USD').amount.toFixed(2)} fees=${this.portfolio.totalFees} limitStage=${this.limitStage}`);
  }
}
