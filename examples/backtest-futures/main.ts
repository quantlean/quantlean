// A future is a chain of contracts: addFuture subscribes to the chain, setFilter narrows it, the slice's futureChains hold
// the contracts with their expiry and open interest. The strategy holds the front contract. Generated ES minute data.
export class FrontContract extends QCAlgorithm {
  private es!: Future;
  private contract: QCSymbol | null = null;

  initialize(): void {
    this.setStartDate(2024, 1, 3);
    this.setEndDate(2024, 1, 5);
    this.setCash(250000);
    this.es = this.addFuture('ES', Resolution.Minute, Market.CME);
    this.es.setFilter(0, 182); // contracts expiring within 182 days
  }

  onData(data: Slice): void {
    if (this.contract && this.portfolio.get(this.contract).invested) return;
    for (const pair of data.futureChains) { // KeyValuePair<Symbol, FuturesChain> per canonical symbol
      const chain = pair.value;
      const contracts = [...chain].sort((a, b) => a.expiry.getTime() - b.expiry.getTime());
      if (!contracts.length) continue;
      const front = contracts[0];
      this.contract = front.symbol;
      this.marketOrder(front.symbol, 1);
      this.debug(`${this.time.toISOString()} front ${front.symbol.value} expiry ${front.expiry.toISOString().slice(0, 10)} oi=${front.openInterest} of ${contracts.length} contracts`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`futures end: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} contract=${this.contract?.value ?? 'none'} multiplier=${this.contract ? this.securities.get(this.contract).symbolProperties.contractMultiplier : 0}`);
  }
}
