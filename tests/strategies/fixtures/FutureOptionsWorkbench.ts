// Options on futures by explicit contracts (the sample data holds four OG contracts over two days of quotes): a gold future
// contract, the option chain the data folder lists for it, one call added by its symbol, a long position and its underlying.
// GC April 2020 and OG, 2020-01-05 .. 2020-01-06.
export class FutureOptionsWorkbench extends QCAlgorithm {
  private gc!: Future;
  private call!: QCSymbol;
  private bought = false;
  private quotes = 0;

  initialize(): void {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 1, 6);
    this.setCash(1_000_000);
    this.gc = this.addFutureContract(QCSymbol.createFuture(Futures.Metals.Gold, Market.COMEX, new Date(Date.UTC(2020, 3, 28))), Resolution.Minute);
    const listed = [...this.optionChain(this.gc.symbol)].sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || a.strike - b.strike);
    this.debug(`future ${this.gc.symbol.value} expiry=${this.gc.expiry.toISOString().slice(0, 10)} multiplier=${this.gc.symbolProperties.contractMultiplier} chain=${listed.map((c) => `${OptionRight[c.right]}@${c.strike}/${c.expiry.toISOString().slice(0, 10)}`).join(',')}`);
    const pick = listed.find((c) => c.right === OptionRight.Call) ?? listed[0];
    const option = this.addFutureOptionContract(pick.symbol, Resolution.Minute);
    this.call = option.symbol;
    this.debug(`option ${option.symbol.value} right=${OptionRight[option.right]} strike=${option.strikePrice} expiry=${option.expiry.toISOString().slice(0, 10)} underlying=${option.underlying.symbol.value} style=${OptionStyle[option.style]} settlement=${SettlementType[option.exerciseSettlement]} multiplier=${option.symbolProperties.contractMultiplier} type=${SecurityType[option.symbol.securityType]}`);
  }

  onData(data: Slice): void {
    if (!data.quoteBars.containsKey(this.call)) return;
    this.quotes++;
    if (this.bought) return;
    this.bought = true;
    const quote = data.quoteBars.get(this.call);
    const security = this.securities.get(this.call);
    this.debug(`first quote ${this.time.toISOString()} bid=${quote.bid?.close} ask=${quote.ask?.close} price=${security.price} underlyingPrice=${this.securities.get(this.gc.symbol).price}`);
    this.marketOrder(this.call, 1);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount}`);
  }

  onEndOfAlgorithm(): void {
    const h = this.portfolio.get(this.call);
    this.debug(`end quotes=${this.quotes} holding=${h.quantity} avg=${h.averagePrice} value=${h.holdingsValue} securities=${this.securities.count} orders=${this.transactions.ordersCount}`);
  }
}
