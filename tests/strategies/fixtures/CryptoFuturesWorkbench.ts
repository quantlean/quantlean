// Crypto futures on Binance: a coin-margined (BTCUSD, settles in BTC) and a stable-margined (ADAUSDT) perpetual, the margin
// interest (funding) data, contract properties, the futures margin model, the cash book across three currencies. 2022-12-13.
export class CryptoFuturesWorkbench extends QCAlgorithm {
  private btc!: CryptoFuture;
  private ada!: CryptoFuture;
  private interest = new Map<string, number>();
  private stage = 0;
  private fills: string[] = [];

  initialize(): void {
    this.setStartDate(2022, 12, 13);
    this.setEndDate(2022, 12, 13);
    this.setTimeZone(TimeZones.Utc);
    this.setBrokerageModel(BrokerageName.BinanceFutures, AccountType.Margin);
    this.btc = this.addCryptoFuture('BTCUSD', Resolution.Minute, Market.Binance);
    this.ada = this.addCryptoFuture('ADAUSDT', Resolution.Minute, Market.Binance);
    this.setCash(1_000_000);
    this.btc.baseCurrency.setAmount(0.5);
    this.ada.quoteCurrency.setAmount(20000);
    this.debug(`btc quote=${this.btc.quoteCurrency.symbol} base=${this.btc.baseCurrency.symbol} multiplier=${this.btc.symbolProperties.contractMultiplier} lot=${this.btc.symbolProperties.lotSize} margin=${this.btc.buyingPowerModel.constructor.name} leverage=${this.btc.leverage} interestModel=${this.btc.marginInterestRateModel.constructor.name} | ada quote=${this.ada.quoteCurrency.symbol} base=${this.ada.baseCurrency.symbol} multiplier=${this.ada.symbolProperties.contractMultiplier} lot=${this.ada.symbolProperties.lotSize} | cashbook=${[...this.portfolio.cashBook].map((k) => `${k.key}:${k.value.amount}`).join(',')}`);
  }

  onData(data: Slice): void {
    for (const kvp of data.get(MarginInterestRate)) {
      const key = kvp.key.value;
      this.interest.set(key, (this.interest.get(key) ?? 0) + 1);
      const cached = this.securities.get(kvp.key).cache.getData(MarginInterestRate);
      if (!cached || cached.interestRate !== kvp.value.interestRate) this.debug(`interest cache mismatch for ${key}`);
    }
    const hour = this.time.getUTCHours();
    if (this.stage === 0 && hour === 10 && data.bars.containsKey(this.btc.symbol) && data.bars.containsKey(this.ada.symbol)) {
      this.stage = 1;
      this.debug(`prices btc=${this.securities.get(this.btc.symbol).price} ada=${this.securities.get(this.ada.symbol).price} btcCash=${this.portfolio.cashBook.get('BTC').amount} usdtCash=${this.portfolio.cashBook.get('USDT').amount}`);
      this.marketOrder(this.btc.symbol, 100, false, 'long btc perp');
      this.marketOrder(this.ada.symbol, -1000, false, 'short ada perp');
    } else if (this.stage === 1 && hour === 20) {
      this.stage = 2;
      const b = this.portfolio.get(this.btc.symbol);
      const a = this.portfolio.get(this.ada.symbol);
      this.debug(`holdings btc qty=${b.quantity} avg=${b.averagePrice} unrealized=${b.unrealizedProfit.toFixed(4)} | ada qty=${a.quantity} avg=${a.averagePrice} unrealized=${a.unrealizedProfit.toFixed(4)} marginUsed=${this.portfolio.totalMarginUsed.toFixed(2)}`);
      this.liquidate();
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.fills.push(`${orderEvent.symbol.value}:${orderEvent.fillQuantity}@${orderEvent.fillPrice}:${orderEvent.orderFee.value.amount}${orderEvent.orderFee.value.currency}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`end interest=${[...this.interest].map(([k, v]) => `${k}=${v}`).sort().join(',')} fills=${this.fills.join(' ')} cashbook=${[...this.portfolio.cashBook].map((k) => `${k.key}:${k.value.amount.toFixed(4)}`).join(',')} invested=${this.portfolio.invested} orders=${this.transactions.ordersCount} fees=${this.portfolio.totalFees.toFixed(2)}`);
  }
}
