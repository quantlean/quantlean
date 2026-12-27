// Crypto on a cash account and forex on a margin account on the same day: the cash book and conversion rates, quote
// bars and bid/ask, fractional quantities and lot sizes, a sell the cash account cannot cover, fees in the quote currency.
export class CryptoForexWorkbench extends QCAlgorithm {
  private btc!: QCSymbol;
  private eurusd!: QCSymbol;
  private stage = 0;
  private quoteBars = 0;
  private tradeBars = 0;
  private events: string[] = [];

  initialize(): void {
    this.setStartDate(2018, 4, 4);
    this.setEndDate(2018, 4, 4);
    this.setAccountCurrency('USD');
    this.setCash(100000);
    this.setCash('BTC', 0.5);
    this.setBrokerageModel(BrokerageName.Coinbase, AccountType.Cash);
    this.btc = this.addCrypto('BTCUSD', Resolution.Minute, Market.Coinbase).symbol;
    this.eurusd = this.addForex('EURUSD', Resolution.Minute, Market.Oanda).symbol;
    const btc = this.securities.get(this.btc);
    const eur = this.securities.get(this.eurusd);
    this.debug(`securities btc quote=${btc.quoteCurrency.symbol} lot=${btc.symbolProperties.lotSize} minOrder=${btc.symbolProperties.minimumOrderSize ?? 'none'} fee=${btc.feeModel.constructor.name} buyingPower=${btc.buyingPowerModel.constructor.name} | eurusd quote=${eur.quoteCurrency.symbol} lot=${eur.symbolProperties.lotSize} pip=${eur.symbolProperties.minimumPriceVariation} leverage=${eur.leverage} fee=${eur.feeModel.constructor.name}`);
    this.debug(`cashbook start: ${[...this.portfolio.cashBook].map((kvp) => `${kvp.key}=${kvp.value.amount}`).join(' ')} total=${this.portfolio.cashBook.totalValueInAccountCurrency}`);
  }

  onData(data: Slice): void {
    if (data.quoteBars.containsKey(this.btc)) this.quoteBars++;
    if (data.bars.containsKey(this.btc)) this.tradeBars++;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0 && minute === 60) {
      this.stage = 1;
      const btc = this.securities.get(this.btc);
      const eur = this.securities.get(this.eurusd);
      this.debug(`prices btc=${btc.price} bid=${btc.bidPrice} ask=${btc.askPrice} rate=${this.portfolio.cashBook.get('BTC').conversionRate} | eurusd=${eur.price} bid=${eur.bidPrice} ask=${eur.askPrice} hasQuote=${data.quoteBars.containsKey(this.eurusd)}`);
      this.marketOrder(this.btc, 0.25, false, 'buy btc');
      this.marketOrder(this.eurusd, 10000, false, 'buy eur');
      // the cash account holds 0.75 BTC after the buy: selling 2 must be refused
      const refused = this.marketOrder(this.btc, -2, false, 'sell too much');
      this.debug(`refused status=${OrderStatus[refused.status]} message=${refused.submitRequest.response.errorMessage.split('.')[0]}`);
    } else if (this.stage === 1 && minute === 180) {
      this.stage = 2;
      this.setHoldings(this.btc, 0.5, false, false, 'setHoldings btc 50%');
      this.limitOrder(this.eurusd, -5000, Math.round(this.securities.get(this.eurusd).price * 1.002 * 100000) / 100000, false, 'eur limit');
    } else if (this.stage === 2 && minute === 600) {
      this.stage = 3;
      this.liquidate();
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled || orderEvent.status === OrderStatus.Invalid) {
      this.events.push(`${orderEvent.symbol.value}:${OrderStatus[orderEvent.status]}:${orderEvent.fillQuantity}@${orderEvent.fillPrice}:${orderEvent.orderFee.value.amount}${orderEvent.orderFee.value.currency}`);
    }
  }

  onEndOfAlgorithm(): void {
    const book = [...this.portfolio.cashBook].map((kvp) => `${kvp.key}=${kvp.value.amount.toFixed(4)}`).join(' ');
    this.debug(`end quoteBars=${this.quoteBars} tradeBars=${this.tradeBars} events=${this.events.join(' ')} cashbook: ${book} total=${this.portfolio.cashBook.totalValueInAccountCurrency.toFixed(2)} btcQty=${this.portfolio.get(this.btc).quantity} eurQty=${this.portfolio.get(this.eurusd).quantity} fees=${this.portfolio.totalFees.toFixed(2)} orders=${this.transactions.ordersCount} open=${this.transactions.getOpenOrders().count}`);
  }
}
