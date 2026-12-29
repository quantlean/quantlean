// The portfolio accounting a user reads: every property of SecurityHolding, SecurityPortfolioManager, CashBook and Cash,
// the transaction manager's queries, and the identities between them, checked after each step of a daily trade sequence
// on SPY (raw prices, so its December 2013 dividend is paid in cash) and IBM: open, add, reduce at a profit, flip short,
// a working limit with a projected holding, cover. Every property is printed once and every identity on every step.
export class AccountingWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private step = 0;
  private dividends: string[] = [];
  private failures: string[] = [];
  private lines: string[] = [];
  private limit: OrderTicket | null = null;

  initialize(): void {
    this.setStartDate(2013, 12, 16);
    this.setEndDate(2013, 12, 27);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Daily, Market.USA, true, 1, false, DataNormalizationMode.Raw).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Daily).symbol;
    this.settings.freePortfolioValuePercentage = 0.01;
  }

  private round2(x: number): number { return Math.round(x * 100) / 100; } // not "r": QCAlgorithm.r is the rho helper

  private check(label: string, ok: boolean, detail: string): void { if (!ok) this.failures.push(`${this.time.toISOString().slice(0, 10)} ${label}: ${detail}`); }

  private identities(): void {
    const p = this.portfolio;
    const holdings = [...p.values].filter((h) => h.invested);
    const sumValue = holdings.reduce((s, h) => s + h.holdingsValue, 0);
    const sumAbsCost = holdings.reduce((s, h) => s + h.absoluteHoldingsCost, 0);
    const sumUnrealized = holdings.reduce((s, h) => s + h.unrealizedProfit, 0);
    const sumFees = [...p.values].reduce((s, h) => s + h.totalFees, 0);
    const sumProfit = [...p.values].reduce((s, h) => s + h.profit, 0);
    const sumSales = [...p.values].reduce((s, h) => s + h.totalSaleVolume, 0);
    this.check('totalHoldingsValue', this.round2(p.totalHoldingsValue) === this.round2(holdings.reduce((s, h) => s + h.absoluteHoldingsValue, 0)), `${p.totalHoldingsValue} vs abs sum`);
    this.check('totalPortfolioValue', this.round2(p.totalPortfolioValue) === this.round2(p.cashBook.totalValueInAccountCurrency + sumValue), `${p.totalPortfolioValue} vs ${p.cashBook.totalValueInAccountCurrency} + ${sumValue}`);
    this.check('totalAbsoluteHoldingsCost', this.round2(p.totalAbsoluteHoldingsCost) === this.round2(sumAbsCost), `${p.totalAbsoluteHoldingsCost} vs ${sumAbsCost}`);
    this.check('totalUnrealizedProfit', this.round2(p.totalUnrealizedProfit) === this.round2(sumUnrealized) && p.totalUnrealisedProfit === p.totalUnrealizedProfit, `${p.totalUnrealizedProfit} vs ${sumUnrealized}`);
    this.check('totalFees', this.round2(p.totalFees) === this.round2(sumFees), `${p.totalFees} vs ${sumFees}`);
    this.check('totalProfit', this.round2(p.totalProfit) === this.round2(sumProfit), `${p.totalProfit} vs ${sumProfit}`);
    this.check('totalNetProfit', this.round2(p.totalNetProfit) === this.round2(sumProfit - sumFees), `${p.totalNetProfit} vs ${sumProfit} - ${sumFees}`);
    this.check('totalSaleVolume', this.round2(p.totalSaleVolume) === this.round2(sumSales), `${p.totalSaleVolume} vs ${sumSales}`);
    this.check('invested', p.invested === holdings.length > 0 && p.holdStock === p.invested, `${p.invested} ${holdings.length}`);
    this.check('marginRemaining', this.round2(p.marginRemaining) === this.round2(p.getMarginRemaining(p.totalPortfolioValue)) && p.marginRemaining <= p.totalPortfolioValue, `${p.marginRemaining} vs ${p.getMarginRemaining(p.totalPortfolioValue)}`);
    this.check('freeBuffer', this.round2(p.totalPortfolioValueLessFreeBuffer) === this.round2(p.totalPortfolioValue * 0.99), `${p.totalPortfolioValueLessFreeBuffer} vs ${p.totalPortfolioValue}`);
    this.check('cash', p.cash === p.cashBook.get('USD').amount && p.cashBook.accountCurrency === 'USD' && p.cashBook.count >= 1, `${p.cash} vs ${p.cashBook.get('USD').amount}`);
    this.check('positions', p.positions.groups.count === holdings.length, `${p.positions.groups.count} vs ${holdings.length}`);
    for (const h of holdings) {
      const price = this.securities.get(h.symbol).price;
      this.check(`${h.symbol.value} quantity`, h.absoluteQuantity === Math.abs(h.quantity) && h.isLong === (h.quantity > 0) && h.isShort === (h.quantity < 0) && h.holdStock && h.price === price, `${h.quantity}`);
      this.check(`${h.symbol.value} value`, this.round2(h.holdingsValue) === this.round2(h.quantity * price) && this.round2(h.absoluteHoldingsValue) === this.round2(Math.abs(h.holdingsValue)), `${h.holdingsValue} vs ${h.quantity} * ${price}`);
      this.check(`${h.symbol.value} cost`, this.round2(h.holdingsCost) === this.round2(h.quantity * h.averagePrice) && this.round2(h.absoluteHoldingsCost) === this.round2(Math.abs(h.holdingsCost)) && this.round2(h.unleveredHoldingsCost) === this.round2(h.holdingsCost / h.leverage) && this.round2(h.unleveredAbsoluteHoldingsCost) === this.round2(h.absoluteHoldingsCost / h.leverage), `${h.holdingsCost} vs ${h.quantity} * ${h.averagePrice} leverage=${h.leverage}`);
      this.check(`${h.symbol.value} unrealized`, Math.abs(h.unrealizedProfit - ((price - h.averagePrice) * h.quantity - h.getQuantityValue(h.quantity).amount * 0)) < Math.max(5, Math.abs(h.unrealizedProfit) * 0.05) && this.round2(h.unrealizedProfitPercent * h.absoluteHoldingsCost) === this.round2(h.unrealizedProfit), `${h.unrealizedProfit} vs (${price} - ${h.averagePrice}) * ${h.quantity}; pct=${h.unrealizedProfitPercent}`);
      this.check(`${h.symbol.value} netProfit`, this.round2(h.netProfit) === this.round2(h.profit - h.totalFees), `${h.netProfit} vs ${h.profit} - ${h.totalFees}`);
      this.check(`${h.symbol.value} quantityValue`, this.round2(h.getQuantityValue(h.quantity).amount) === this.round2(h.holdingsValue) && this.round2(h.getQuantityValue(h.quantity, h.averagePrice).amount) === this.round2(h.holdingsCost), `${h.getQuantityValue(h.quantity).amount}`);
      this.check(`${h.symbol.value} security`, (h as unknown as { security: Security }).security.symbol.equals(h.symbol) && h.type === h.symbol.securityType, `${h.type}`);
    }
  }

  onData(slice: Slice): void {
    for (const d of slice.dividends.values) this.dividends.push(`${d.symbol.value}:${d.distribution}@${d.referencePrice}`);
    if (!slice.bars.containsKey(this.spy) || !slice.bars.containsKey(this.ibm)) return;
    const p = this.portfolio;
    const spy = p.get(this.spy), ibm = p.get(this.ibm);
    switch (this.step) {
      case 0: // open both
        this.marketOrder(this.spy, 100);
        this.marketOrder(this.ibm, -50);
        break;
      case 1: // add to SPY: the average price moves; the dividend of the 20th is paid to the long
        this.marketOrder(this.spy, 100);
        this.lines.push(`holding ${spy.symbol.value} qty=${spy.quantity} avg=${spy.averagePrice} price=${spy.price} invested=${spy.invested} long=${spy.isLong} short=${spy.isShort} leverage=${spy.leverage} target=${spy.target} lastTradeProfit=${spy.lastTradeProfit} totalDividends=${spy.totalDividends} totalFees=${spy.totalFees} totalSaleVolume=${spy.totalSaleVolume} type=${SecurityType[spy.type]}`);
        break;
      case 2: // reduce SPY: a realized profit, last trade profit, sale volume; the short IBM keeps running
        this.marketOrder(this.spy, -150);
        break;
      case 3: { // a working limit far away: open orders, remaining quantity, projected holdings; then cover IBM
        this.limit = this.limitOrder(this.spy, 10, this.round2(spy.price * 0.8), false, 'patient'); // LEAN has no tag-only overload: asynchronous comes first
        const remaining = this.transactions.getOpenOrdersRemainingQuantity(this.spy);
        const projected = this.transactions.getProjectedHoldings(this.securities.get(this.spy));
        const open = [...this.transactions.getOpenOrders()].length, openTickets = [...this.transactions.getOpenOrderTickets((t: OrderTicket) => t.symbol.equals(this.spy))].length;
        const spyTickets = [...this.transactions.getOrderTickets((t: OrderTicket) => t.symbol.equals(this.spy))].length, byBrokerage = [...this.transactions.getOrdersByBrokerageId('1')].length;
        this.lines.push(`openOrders open=${open} openSpyTickets=${openTickets} remaining=${remaining} projected=${projected.holdingsQuantity}/${projected.openOrdersQuantity}/${projected.projectedQuantity} spyTickets=${spyTickets} byBrokerageId=${byBrokerage} lastOrderId=${this.transactions.lastOrderId} ordersCount=${this.transactions.ordersCount} minimumOrderSize=${this.transactions.minimumOrderSize}`);
        this.marketOrder(this.ibm, 50);
        break;
      }
      case 4: { // after the dividend: cash book and cash entries
        const usd = p.cashBook.get('USD');
        this.lines.push(`cash usd=${this.round2(usd.amount)} symbol=${usd.symbol} currencySymbol=${usd.currencySymbol} rate=${usd.conversionRate} valueInAccount=${this.round2(usd.valueInAccountCurrency)} securitySymbols=${[...usd.securitySymbols].length} total=${this.round2(p.cashBook.totalValueInAccountCurrency)} keys=${[...p.cashBook.keys].join(',')} convert=${this.round2(p.cashBook.convertToAccountCurrency(10, 'USD'))}/${this.round2(p.cashBook.convert(10, 'USD', 'USD'))} unsettled=${p.unsettledCash} unsettledKeys=${[...p.unsettledCashBook.keys].join(',')}`);
        this.lines.push(`ibm closed qty=${ibm.quantity} invested=${ibm.invested} profit=${this.round2(ibm.profit)} netProfit=${this.round2(ibm.netProfit)} fees=${this.round2(ibm.totalFees)} lastTradeProfit=${this.round2(ibm.lastTradeProfit)} saleVolume=${this.round2(ibm.totalSaleVolume)} unrealized=${ibm.unrealizedProfit} holdingsValue=${ibm.holdingsValue} avg=${ibm.averagePrice}`);
        this.lines.push(`spy after dividend qty=${spy.quantity} totalDividends=${this.round2(spy.totalDividends)} dividends=${this.dividends.join(' ')}`);
        break;
      }
      case 5:
        this.limit?.cancel();
        this.liquidate();
        break;
      default:
        break;
    }
    this.identities();
    this.step++;
  }

  onEndOfAlgorithm(): void {
    this.identities();
    const p = this.portfolio;
    for (const l of this.lines) this.debug(l);
    for (const f of this.failures) this.debug(`failed ${f}`);
    this.debug(`end steps=${this.step} failures=${this.failures.length} invested=${p.invested} cash=${this.round2(p.cash)} tpv=${this.round2(p.totalPortfolioValue)} profit=${this.round2(p.totalProfit)} netProfit=${this.round2(p.totalNetProfit)} fees=${this.round2(p.totalFees)} sales=${this.round2(p.totalSaleVolume)} orders=${this.transactions.ordersCount} spyDividends=${this.round2(p.get(this.spy).totalDividends)} count=${p.count} keys=${[...p.keys].map((k) => k.value).sort().join(',')}`);
  }
}
