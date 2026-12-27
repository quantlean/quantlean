// Equity options the way a user trades them: the chain of an underlying with a filter, picking contracts by strike and
// expiry, Greeks and implied volatility, a long straddle, a single contract subscription, the chain provider, exercise.
export class OptionsWorkbench extends QCAlgorithm {
  private goog!: QCSymbol;
  private option!: Option;
  private call: QCSymbol | null = null;
  private put: QCSymbol | null = null;
  private chainsSeen = 0;
  private contractsSeen = 0;
  private exercised = false;
  private extra: QCSymbol | null = null;

  initialize(): void {
    this.setStartDate(2015, 12, 23);
    this.setEndDate(2015, 12, 24);
    this.setCash(500000);
    this.goog = this.addEquity('GOOG', Resolution.Minute).symbol;
    this.option = this.addOption('GOOG', Resolution.Minute);
    this.option.setFilter((u: OptionFilterUniverse) => u.includeWeeklys().strikes(-3, 3).expiration(0, 40));
    this.option.priceModel = OptionPriceModels.QuantLib.crankNicolsonFD(); // the QuantLib models are a nested static class
    this.setSecurityInitializer((security: Security) => { if (security.type === SecurityType.Option) (security as Option).priceModel = OptionPriceModels.blackScholes(); });
    const listed = [...this.optionChainProvider.getOptionContractList(this.goog, this.time)];
    this.debug(`chain provider: ${listed.length} contracts, expiries=${[...new Set(listed.map((s) => s.id.date.toISOString().slice(0, 10)))].sort().join(',')}`);
  }

  onData(data: Slice): void {
    if (!data.optionChains.containsKey(this.option.symbol)) return; // get() is the C# indexer: it throws for a missing key
    const chain = data.optionChains.get(this.option.symbol);
    this.chainsSeen++;
    this.contractsSeen += chain.contracts.count;
    if (this.call && !this.extra) {
      // a single contract subscribed by its symbol: a later expiry's call one strike up, once the chain lists one
      const front = this.securities.get(this.call) as Option;
      const next = [...chain].filter((c) => c.right === OptionRight.Call && c.strike > front.strikePrice && c.expiry.getTime() > front.expiry.getTime()).sort((a, b) => a.expiry.getTime() - b.expiry.getTime() || a.strike - b.strike)[0];
      if (next) {
        const added = this.addOptionContract(next.symbol, Resolution.Minute);
        this.extra = added.symbol;
        this.debug(`extra contract ${added.symbol.value} right=${OptionRight[added.right]} strike=${added.strikePrice} expiry=${added.expiry.toISOString().slice(0, 10)} multiplier=${added.symbolProperties.contractMultiplier} underlying=${added.underlying.symbol.value}`);
      }
    }
    if (this.call) return;
    const underlying = chain.underlying.price;
    const contracts = [...chain].filter((c) => c.expiry.getTime() > this.time.getTime());
    const expiry = contracts.map((c) => c.expiry.getTime()).sort((a, b) => a - b)[0];
    const atm = contracts.filter((c) => c.expiry.getTime() === expiry).sort((a, b) => Math.abs(a.strike - underlying) - Math.abs(b.strike - underlying));
    const call = atm.find((c) => c.right === OptionRight.Call);
    const put = atm.find((c) => c.right === OptionRight.Put && c.strike === call?.strike);
    if (!call || !put) return;
    this.call = call.symbol;
    this.put = put.symbol;
    this.debug(`straddle ${this.time.toISOString()} underlying=${underlying} strike=${call.strike} expiry=${call.expiry.toISOString().slice(0, 10)} call bid/ask=${call.bidPrice}/${call.askPrice} last=${call.lastPrice} oi=${call.openInterest} iv=${call.impliedVolatility.toFixed(4)} delta=${call.greeks.delta.toFixed(4)} gamma=${call.greeks.gamma.toFixed(5)} vega=${call.greeks.vega.toFixed(4)} theta=${call.greeks.theta.toFixed(4)} rho=${call.greeks.rho.toFixed(4)} theo=${call.theoreticalPrice.toFixed(4)} putDelta=${put.greeks.delta.toFixed(4)} symbol=${call.symbol.value} id=${call.symbol.id}`);
    this.marketOrder(this.call, 2);
    this.marketOrder(this.put, 2);
  }

  onEndOfDay(symbol: QCSymbol): void {
    if (!this.exercised && symbol.equals(this.goog) && this.time.getUTCDate() === 24 && this.call && this.portfolio.get(this.call).invested) {
      this.exercised = true;
      const ticket = this.exerciseOption(this.call, 1);
      this.debug(`exercise ${this.call.value}: ticket ${ticket.orderId} status=${OrderStatus[ticket.status]} type=${OrderType[ticket.orderType]}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`fill ${orderEvent.symbol.value} ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} ${orderEvent.isAssignment ? 'assignment' : ''}${orderEvent.message}`);
  }

  onAssignmentOrderEvent(assignmentEvent: OrderEvent): void {
    this.debug(`assignment ${assignmentEvent.symbol.value} ${assignmentEvent.fillQuantity}`);
  }

  onEndOfAlgorithm(): void {
    const callQty = this.call ? this.portfolio.get(this.call).quantity : 0;
    const putQty = this.put ? this.portfolio.get(this.put).quantity : 0;
    const extraPrice = this.extra ? this.securities.get(this.extra).price : 0;
    this.debug(`end chains=${this.chainsSeen} contracts=${this.contractsSeen} call=${callQty} put=${putQty} shares=${this.portfolio.get(this.goog).quantity} extraPrice=${extraPrice} securities=${this.securities.count} orders=${this.transactions.ordersCount} equity=${this.portfolio.totalPortfolioValue.toFixed(2)}`);
  }
}
