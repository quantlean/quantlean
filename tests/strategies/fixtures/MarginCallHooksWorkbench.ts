// The margin call hook of a JavaScript strategy, every way it can answer: SPY and IBM at forty times leverage, nineteen times
// the equity in each, and the first hour of 2013-10-08 takes the margin below zero. LEAN hands onMarginCall the requests its
// margin call model generated, then executes the list it is left with; the tag of the executed orders says whose list that
// was. `mode`: observe (no return), same (return the list handed in), replace (return a new array of own requests), inplace
// (clear the list and add own requests), empty (return an empty array: an error).
export class MarginCallHooksWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private mode = 'observe';
  private calls = 0;
  private handed: string[] = [];
  private executed: string[] = [];
  private warnings = 0;
  private bought = false;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100_000);
    this.mode = this.getParameter('mode', 'observe');
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.securities.get(this.spy).setLeverage(40);
    this.securities.get(this.ibm).setLeverage(40);
  }

  onData(data: Slice): void {
    if (this.bought || !data.bars.containsKey(this.spy) || !data.bars.containsKey(this.ibm)) return;
    this.bought = true;
    this.setHoldings(this.spy, 19);
    this.setHoldings(this.ibm, 19);
  }

  onMarginCall(requests: Iterable<SubmitOrderRequest>): any {
    this.calls++;
    const list = requests as any; // the List<SubmitOrderRequest> the engine handed in
    const handed = [...requests];
    this.handed.push(handed.map((r) => `${r.symbol.value}:${r.quantity}:${r.tag}`).join(','));
    // own requests: the same liquidations, tagged by the strategy
    const own = handed.map((r) => new SubmitOrderRequest(r.orderType, r.securityType, r.symbol, r.quantity, 0, 0, this.utcTime, `js ${this.mode}`));
    switch (this.mode) {
      case 'same': return requests;
      case 'replace': return own;
      case 'inplace': list.clear(); for (const r of own) list.add(r); return undefined;
      case 'empty': return [];
      default: return undefined;
    }
  }

  onMarginCallWarning(): void { this.warnings++; }

  onOrderEvent(e: OrderEvent): void {
    if (e.status !== OrderStatus.Filled) return;
    const order = this.transactions.getOrderById(e.orderId);
    if (order.tag.includes('Margin Call') || order.tag.startsWith('js ')) this.executed.push(`${order.symbol.value}:${e.fillQuantity}:${order.tag}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`handed ${this.handed.join(' | ')}`);
    this.debug(`executed ${this.executed.join(' | ')}`);
    this.debug(`end mode=${this.mode} calls=${this.calls} warnings=${this.warnings} executed=${this.executed.length} orders=${this.transactions.ordersCount} invested=${this.portfolio.invested}`);
  }
}
