// Portfolio and margin: leverage, buying power and maximum order sizes, shorting, setHoldings across symbols with
// liquidation of the rest, calculateOrderQuantity, margin remaining and cash going negative, the margin call hooks,
// holdings bookkeeping per security and in total. Logs what the test checks.
export class PortfolioWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private bac!: QCSymbol;
  private day = 0;
  private lastDay = '';
  private marginCalls = 0;
  private marginWarnings = 0;
  private lines: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.bac = this.addEquity('BAC', Resolution.Minute).symbol;
    this.securities.get(this.spy).setLeverage(4);
    this.securities.get(this.ibm).setLeverage(2);
    this.securities.get(this.bac).setLeverage(1);
    this.settings.freePortfolioValuePercentage = 0;
    this.debug(`leverage spy=${this.securities.get(this.spy).leverage} ibm=${this.securities.get(this.ibm).leverage} bac=${this.securities.get(this.bac).leverage} marginCallModel=${this.portfolio.marginCallModel.constructor.name}`);
  }

  onData(data: Slice): void {
    const today = this.time.toISOString().slice(0, 10);
    if (today !== this.lastDay) { this.lastDay = today; this.day++; }
    if (!data.bars.containsKey(this.spy) || !data.bars.containsKey(this.ibm) || !data.bars.containsKey(this.bac)) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (minute !== 10 * 60) return;
    const p = this.portfolio;
    if (this.day === 1) {
      // what can be bought: the buying power model's answer per symbol at full leverage
      const spyQty = this.calculateOrderQuantity(this.spy, 1);
      const bacQty = this.calculateOrderQuantity(this.bac, 1);
      const spyMax = this.securities.get(this.spy).buyingPowerModel.getMaximumOrderQuantityForTargetBuyingPower(new GetMaximumOrderQuantityForTargetBuyingPowerParameters(p, this.securities.get(this.spy), 1, 0)).quantity;
      this.lines.push(`day1 spyQty=${spyQty} bacQty=${bacQty} spyMax=${spyMax} buyingPowerSpy=${p.getBuyingPower(this.spy, OrderDirection.Buy).toFixed(0)} buyingPowerBac=${p.getBuyingPower(this.bac, OrderDirection.Buy).toFixed(0)} marginRemaining=${p.marginRemaining.toFixed(0)}`);
      // long 150% SPY (2x leverage used), short 50% IBM
      this.setHoldings(this.spy, 1.5);
      this.setHoldings(this.ibm, -0.5);
    } else if (this.day === 2) {
      const spy = p.get(this.spy);
      const ibm = p.get(this.ibm);
      this.lines.push(`day2 spy qty=${spy.quantity} isLong=${spy.isLong} ibm qty=${ibm.quantity} isShort=${ibm.isShort} cash=${p.cash.toFixed(0)} holdings=${p.totalHoldingsValue.toFixed(0)} absHoldings=${p.totalAbsoluteHoldingsCost.toFixed(0)} marginUsed=${p.totalMarginUsed.toFixed(0)} remaining=${p.marginRemaining.toFixed(0)} tpv=${p.totalPortfolioValue.toFixed(0)} unrealized=${p.totalUnrealizedProfit.toFixed(0)} invested=${p.invested} shortOk=${ibm.quantity < 0}`);
      // rotate into BAC and IBM long, liquidating everything else in one call
      this.setHoldings([new PortfolioTarget(this.bac, 0.5), new PortfolioTarget(this.ibm, 0.3)], true, false, 'rotate');
    } else if (this.day === 3) {
      this.lines.push(`day3 spy=${p.get(this.spy).quantity} ibm=${p.get(this.ibm).quantity} bac=${p.get(this.bac).quantity} invested=${[...p.values].filter((h) => h.invested).map((h) => h.symbol.value).sort().join(',')} fees=${p.totalFees.toFixed(2)} profit=${p.totalProfit.toFixed(2)} netProfit=${p.totalNetProfit.toFixed(2)}`);
      // more than the buying power allows at 1x leverage: refused
      const ticket = this.marketOrder(this.bac, this.calculateOrderQuantity(this.bac, 1) * 3, false, 'too much bac');
      this.lines.push(`day3 oversized status=${OrderStatus[ticket.status]} error=${ticket.submitRequest.response.errorCode}`);
    } else if (this.day === 4) {
      this.liquidate(undefined, false, 'flat');
    } else if (this.day === 5) {
      this.lines.push(`day5 invested=${p.invested} cash=${p.cash.toFixed(0)} tpv=${p.totalPortfolioValue.toFixed(0)} closedTrades=${this.tradeBuilder.closedTrades.count} orders=${this.transactions.ordersCount} filled=${this.transactions.getOrders((o: Order) => o.status === OrderStatus.Filled).toArray().length}`);
    }
  }

  onMarginCall(requests: Iterable<SubmitOrderRequest>): void {
    this.marginCalls++;
  }

  onMarginCallWarning(): void {
    this.marginWarnings++;
  }

  onEndOfAlgorithm(): void {
    for (const line of this.lines) this.debug(line);
    this.debug(`end marginCalls=${this.marginCalls} marginWarnings=${this.marginWarnings} orders=${this.transactions.ordersCount}`);
  }
}
