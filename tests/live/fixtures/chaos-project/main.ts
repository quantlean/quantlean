// Block 7 fixture: trades BTCUSD ticks of the chaos exchange (modules/chaos.brokerage.ts). The `chaos` parameter is the tag
// of the first order, which tells the brokerage how to misbehave; a second, plain market order follows to show that the
// loop still works afterwards. Logs what tests/live/chaos.test.mjs checks: every order event, the connection callbacks, the
// final state of the orders and of the portfolio.
export class ChaosLive extends QCAlgorithm {
  private btc!: QCSymbol;
  private chaos = '';
  private ticks = 0;
  private stage = 0;
  private firstId = 0;
  private secondId = 0;
  private disconnects = 0;
  private reconnects = 0;

  initialize(): void {
    this.setCash(100000);
    this.btc = this.addCrypto('BTCUSD', Resolution.Tick, Market.Coinbase).symbol;
    this.chaos = this.getParameter('chaos', 'plain');
    this.debug(`Init ${this.chaos}`);
  }

  onData(data: Slice): void {
    const ticks = data.ticks.get(this.btc);
    if (!ticks) return;
    this.ticks++;
    const price = this.securities.get(this.btc).price;
    if (price <= 0) return;
    if (this.stage === 0 && this.ticks >= 3) {
      this.stage = 1;
      if (['late-fill', 'cancel-replay', 'vanish', 'dark-fill', 'update-refused', 'late-report', 'late-report-anonymous', 'late-report-rounded', 'fill-after-snapshot', 'race-order', 'split-report', 'resting', 'phantom-cancel'].includes(this.chaos)) {
        // a resting limit order far from the market
        this.firstId = this.limitOrder(this.btc, 1, Math.round(price * 0.5 * 100) / 100, false, this.chaos).orderId;
      } else {
        this.firstId = this.marketOrder(this.btc, 1, false, this.chaos).orderId;
      }
      this.debug(`Placed first ${this.firstId}`);
    } else if (this.stage === 1 && this.ticks >= 8 && (this.chaos === 'late-fill' || this.chaos === 'cancel-replay' || this.chaos === 'phantom-cancel')) {
      this.stage = 2;
      const response = this.transactions.getOrderTicket(this.firstId).cancel('cancel the resting order');
      this.debug(`Cancel requested ${response.isSuccess ? 'ok' : response.errorMessage}`);
    } else if (this.stage === 1 && this.ticks >= 8 && this.chaos === 'update-refused') {
      this.stage = 2;
      // the exchange refuses amendments: LEAN's request must fail and the order keep its price
      const ticket = this.transactions.getOrderTicket(this.firstId);
      const before = ticket.get(OrderField.LimitPrice);
      const response = ticket.update(Object.assign(new UpdateOrderFields(), { limitPrice: Math.round(price * 0.6 * 100) / 100 }));
      this.debug(`Update ${response.isSuccess ? 'ok' : `failed ${OrderResponseErrorCode[response.errorCode] ?? response.errorCode}`} limit ${before} -> ${ticket.get(OrderField.LimitPrice)}`);
    } else if (this.stage < 3 && this.ticks >= 25 && this.chaos !== 'resting' && this.chaos !== 'chain') {
      // `resting` is the scenario of the kill switch tests: one order resting at the venue and nothing else, so that the count
      // the kill switch reports does not depend on whether the engine was ended before or after this second order
      this.stage = 3;
      this.secondId = this.marketOrder(this.btc, 0.5, false, 'plain').orderId;
      this.debug(`Placed second ${this.secondId}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    // `chain`: the second order is placed from inside the fill event of the first (the transaction handler processes the request
    // on the algorithm thread, re-entering itself while it hands out the event)
    if (this.chaos === 'chain' && orderEvent.orderId === this.firstId && orderEvent.status === OrderStatus.Filled && !this.secondId) {
      this.secondId = this.marketOrder(this.btc, 0.5, false, 'plain').orderId;
      this.debug(`Placed second ${this.secondId} from the fill event of the first`);
    }
    const ticket = this.transactions.getOrderTicket(orderEvent.orderId);
    this.debug(`OrderEvent ${orderEvent.orderId} ${OrderStatus[orderEvent.status] ?? orderEvent.status} fill=${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount} ticketFilled=${ticket?.quantityFilled ?? 'none'} msg=${orderEvent.message}`);
  }

  onBrokerageDisconnect(): void {
    this.disconnects++;
    this.debug(`BrokerageDisconnect ${this.disconnects}`);
  }

  onBrokerageReconnect(): void {
    this.reconnects++;
    this.debug(`BrokerageReconnect ${this.reconnects}`);
  }

  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void {
    this.debug(`BrokerageMessage ${BrokerageMessageType[messageEvent.type] ?? messageEvent.type} ${messageEvent.code} ${messageEvent.message}`);
  }

  onEndOfAlgorithm(): void {
    const status = (id: number) => (id ? OrderStatus[this.transactions.getOrderById(id).status] : 'none');
    const holding = this.portfolio.get(this.btc);
    this.debug(`End qty=${holding.quantity} avg=${holding.averagePrice} cash=${this.portfolio.cashBook.get('USD').amount} fees=${this.portfolio.totalFees} first=${status(this.firstId)} second=${status(this.secondId)} open=${this.transactions.getOpenOrders().length} disconnects=${this.disconnects} reconnects=${this.reconnects} ticks=${this.ticks} held=${this.portfolio.values.toArray().filter((h) => h.invested).map((h) => `${h.symbol.value}:${h.quantity}@${h.averagePrice}`).sort().join(',')}`);
  }
}
