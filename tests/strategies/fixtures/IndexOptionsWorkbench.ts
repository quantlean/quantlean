// Index options: the SPX index, its SPXW weekly chain with a filter, a 0DTE at-the-money contract, European style and cash
// settlement at expiry, the settlement order event. 2021-01-04 (one day of sample data).
export class IndexOptionsWorkbench extends QCAlgorithm {
  private spx!: QCSymbol;
  private spxw!: IndexOption;
  private contract: QCSymbol | null = null;
  private events: string[] = [];
  private cashBefore = 0;

  initialize(): void {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 5); // the 0DTE contract expires after the 4th's close: the settlement runs on the next day
    this.setCash(1_000_000);
    this.spx = this.addIndex('SPX', Resolution.Minute).symbol;
    this.spxw = this.addIndexOption('SPX', 'SPXW', Resolution.Minute);
    this.spxw.setFilter((u: OptionFilterUniverse) => u.strikes(0, 1).expiration(0, 7).includeWeeklys());
    this.debug(`index ${this.spx.value} type=${SecurityType[this.spx.securityType]} tradable=${this.securities.get(this.spx).isTradable} option=${this.spxw.symbol.value} canonical=${this.spxw.symbol.isCanonical()} type=${SecurityType[this.spxw.symbol.securityType]} underlying=${this.spxw.symbol.underlying.value}`);
  }

  onData(data: Slice): void {
    if (this.contract || !data.optionChains.containsKey(this.spxw.symbol)) return;
    const chain = data.optionChains.get(this.spxw.symbol);
    const underlying = chain.underlying.price;
    const contracts = [...chain].sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || Math.abs(underlying - a.strike) - Math.abs(underlying - b.strike) || b.right - a.right);
    const atm = contracts[0];
    if (!atm) return;
    this.contract = atm.symbol;
    const security = this.securities.get(atm.symbol) as IndexOption;
    this.cashBefore = this.portfolio.cash;
    this.debug(`contract ${atm.symbol.value} right=${OptionRight[atm.right]} strike=${atm.strike} expiry=${atm.expiry.toISOString().slice(0, 10)} underlying=${underlying} style=${OptionStyle[security.style]} settlement=${SettlementType[security.exerciseSettlement]} multiplier=${security.symbolProperties.contractMultiplier} bid/ask=${atm.bidPrice}/${atm.askPrice} iv=${atm.impliedVolatility.toFixed(4)} delta=${atm.greeks.delta.toFixed(4)} chain=${chain.contracts.count} expiries=${[...new Set(contracts.map((c) => c.expiry.toISOString().slice(0, 10)))].join(',')}`);
    this.marketOrder(atm.symbol, 1);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) {
      const order = this.transactions.getOrderById(orderEvent.orderId);
      this.events.push(`${OrderType[order.type]}:${orderEvent.symbol.value}:${orderEvent.fillQuantity}@${orderEvent.fillPrice}:${orderEvent.message}`);
    }
  }

  onEndOfAlgorithm(): void {
    const holding = this.contract ? this.portfolio.get(this.contract).quantity : 0;
    this.debug(`end events=${this.events.join(' | ')} holding=${holding} indexHolding=${this.portfolio.get(this.spx).quantity} cashDelta=${(this.portfolio.cash - this.cashBefore).toFixed(2)} spxPrice=${this.securities.get(this.spx).price} orders=${this.transactions.ordersCount}`);
  }
}
