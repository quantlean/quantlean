// addOption subscribes to the chain of an underlying; setFilter picks strikes/expirations; the slice's optionChains hold the
// contracts with Greeks and open interest. Synthetic SPY option data written by scripts/make-option-data.mjs (see README).
export class CoveredCall extends QCAlgorithm {
  private spy!: QCSymbol;
  private option!: Option;
  private call: QCSymbol | null = null;

  initialize(): void {
    this.setStartDate(2024, 1, 3);
    this.setEndDate(2024, 1, 5);
    this.setCash(200000);
    this.spy = this.addEquity('SPY', Resolution.Minute, Market.USA).symbol;
    this.option = this.addOption('SPY', Resolution.Minute, Market.USA);
    this.option.setFilter((u: OptionFilterUniverse) => u.strikes(-5, 5).expiration(0, 60));
    this.option.priceModel = OptionPriceModels.blackScholes();
  }

  onData(data: Slice): void {
    if (this.call) return;
    for (const pair of data.optionChains) this.pickCall(pair.value); // KeyValuePair<Symbol, OptionChain> per canonical symbol
  }

  private pickCall(chain: OptionChain): void {
    const calls = [...chain].filter((c) => c.right === OptionRight.Call && c.expiry.getTime() > this.time.getTime()).sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || a.strike - b.strike);
    const underlying = this.securities.get(this.spy).price;
    const otm = calls.find((c) => c.strike > underlying) ?? calls[0];
    if (!otm) return;
    this.call = otm.symbol;
    this.marketOrder(this.spy, 100);
    this.marketOrder(this.call, -1); // covered: short one call against 100 shares
    this.debug(`${this.time.toISOString()} call ${otm.symbol.value} strike ${otm.strike} expiry ${otm.expiry.toISOString().slice(0, 10)} bid/ask ${otm.bidPrice}/${otm.askPrice} delta=${otm.greeks.delta.toFixed(3)} iv=${otm.impliedVolatility.toFixed(3)} oi=${otm.openInterest}`);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice}`);
  }

  onAssignmentOrderEvent(assignmentEvent: OrderEvent): void {
    this.debug(`assigned: ${assignmentEvent}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`options end: equity=${this.portfolio.totalPortfolioValue.toFixed(2)} shares=${this.portfolio.get(this.spy).quantity} calls=${this.call ? this.portfolio.get(this.call).quantity : 0}`);
  }
}
