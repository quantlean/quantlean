// Futures the way a user trades them: the chain of a root symbol with a filter, the front contract, the continuous
// contract and its mapping, contract properties and margin, a roll by symbol-changed events, history of the continuous
// contract.
export class FuturesWorkbench extends QCAlgorithm {
  private es!: Future;
  private front: QCSymbol | null = null;
  private chainsSeen = 0;
  private mapped: string[] = [];
  private changes: string[] = [];
  private continuousBars = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1_000_000);
    this.es = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME, true, 0, false, DataMappingMode.OpenInterest, DataNormalizationMode.BackwardsRatio, 0);
    this.es.setFilter(0, 182);
    this.debug(`future ${this.es.symbol.value} canonical=${this.es.symbol.isCanonical()} mapped=${this.es.mapped?.value ?? 'none'} multiplier=${this.es.symbolProperties.contractMultiplier} minTick=${this.es.symbolProperties.minimumPriceVariation} margin=${this.es.buyingPowerModel.constructor.name} exchange=${this.es.exchange.timeZone}`);
    const history = this.history(this.es.symbol, 3, Resolution.Daily).toArray();
    const span = this.history(this.es.symbol, TimeSpan.fromDays(5), Resolution.Daily).toArray();
    this.debug(`continuous history in initialize: periods=${history.length} span=${span.length} slices`);
  }

  onData(data: Slice): void {
    for (const change of data.symbolChangedEvents.values) this.changes.push(`${change.oldSymbol}->${change.newSymbol}`);
    if (data.bars.containsKey(this.es.symbol)) this.continuousBars++;
    const chain = data.futureChains.get(this.es.symbol);
    if (!chain) return;
    this.chainsSeen++;
    const mappedNow = this.es.mapped?.value ?? 'none';
    if (this.mapped[this.mapped.length - 1] !== mappedNow) this.mapped.push(mappedNow);
    if (this.front) return;
    const contracts = [...chain].sort((a, b) => a.expiry.getTime() - b.expiry.getTime());
    const front = contracts[0];
    if (!front) return;
    this.front = front.symbol;
    const security = this.securities.get(this.front);
    const daily = this.history(this.es.symbol, 3, Resolution.Daily).toArray();
    const minute = this.history(this.es.symbol, 30, Resolution.Minute).toArray();
    const mappedMinute = this.history(this.es.mapped, 30, Resolution.Minute).toArray();
    const mappedSpan = this.history(this.es.mapped, TimeSpan.fromHours(3), Resolution.Minute).toArray();
    this.debug(`history continuous daily=${daily.length} minute=${minute.length} mappedMinute=${mappedMinute.length} mappedSpan=${mappedSpan.length} firstDaily=${daily.length ? daily[0].endTime.toISOString().slice(0, 10) : '-'}`);
    this.debug(`front ${front.symbol.value} expiry=${front.expiry.toISOString().slice(0, 10)} last=${front.lastPrice} bid/ask=${front.bidPrice}/${front.askPrice} oi=${front.openInterest} volume=${front.volume} contracts=${contracts.map((c) => c.symbol.value).join(',')} multiplier=${security.symbolProperties.contractMultiplier} leverage=${security.leverage}`);
    this.marketOrder(this.front, 2);
    this.marketOrder(this.es.mapped, -1);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount}`);
  }

  onEndOfAlgorithm(): void {
    const holding = this.front ? this.portfolio.get(this.front) : null;
    this.debug(`end chains=${this.chainsSeen} continuousBars=${this.continuousBars} mapped=${this.mapped.join('>')} changes=${this.changes.length} qty=${holding?.quantity ?? 0} avg=${holding?.averagePrice ?? 0} marginUsed=${this.portfolio.totalMarginUsed.toFixed(2)} unrealized=${holding?.unrealizedProfit.toFixed(2) ?? 0} orders=${this.transactions.ordersCount} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
  }
}
