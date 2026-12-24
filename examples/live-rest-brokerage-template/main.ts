// A minimal live strategy for the REST brokerage template: buys a small position once a price is known and reports
// the brokerage events. Market data comes from a data provider module (see README) because the REST template has no stream.
export class RestLive extends QCAlgorithm {
  private btc!: QCSymbol;
  private bought = false;

  initialize(): void {
    this.setAccountCurrency('USDT');
    this.setCash('USDT', 1000);
    this.btc = this.addCrypto('BTCUSDT', Resolution.Minute, Market.Binance).symbol;
  }

  onData(data: Slice): void {
    if (this.bought || !data.bars.containsKey(this.btc)) return;
    this.bought = true;
    this.marketOrder(this.btc, 0.001, false, 'template');
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.debug(`OrderEvent #${orderEvent.orderId} ${OrderStatus[orderEvent.status]} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} ${orderEvent.message}`);
  }

  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void {
    this.debug(`BrokerageMessage ${BrokerageMessageType[messageEvent.type]} ${messageEvent.code} ${messageEvent.message}`);
  }
}
