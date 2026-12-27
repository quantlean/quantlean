// DateTime kinds across the bridge: a Date that came from a UTC DateTime (utcTime, the utcTime of an order event) keeps
// DateTimeKind.Utc when it goes back to C# (an argument, a dictionary value); a Date made in JS stays Unspecified (a wall
// clock, like `new DateTime(y, m, d)`). Newtonsoft writes a UTC-kind DateTime with a trailing Z, an unspecified one without.

export class DateKindAlgorithm extends QCAlgorithm {
  private lines: string[] = [];
  private spy!: QCSymbol;

  kindOf(d: Date): string {
    const json: string = Extensions.serializeJsonToString(d);
    return json.endsWith('Z"') ? 'Utc' : 'Unspecified';
  }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.lines.push(`js date kind ${this.kindOf(new Date(Date.UTC(2013, 9, 7, 12)))}`);
    this.lines.push(`utcTime kind ${this.kindOf(this.utcTime)}`);
    this.lines.push(`time kind ${this.kindOf(this.time)}`);
    // a dictionary value keeps the kind too
    const map = new Map<string, Date>([['u', this.utcTime], ['t', this.time]]);
    const json: string = Extensions.serializeJsonToString(map);
    this.lines.push(`map ${json}`);
    // a callback result: a Func<DateTime, DateTime?> that returns the UTC date it received, as a rebalancing function does
    // (createTargets asks the function whether a rebalance is due at the algorithm's UTC time and converts its result)
    let seen = '';
    const model = new EqualWeightingPortfolioConstructionModel((time: Date) => { seen = this.kindOf(time); return time; });
    const targets = [...model.createTargets(this, [])];
    this.lines.push(`callback date in ${seen} out ok targets ${targets.length}`);
  }

  onData(slice: Slice): void {
    if (!this.portfolio.invested) {
      // the order request's time comes through JS: LEAN stores it as the order's time, which must stay UTC
      const request = new SubmitOrderRequest(OrderType.Market, SecurityType.Equity, this.spy, 10, 0, 0, this.utcTime, 'from request');
      this.transactions.addOrder(request);
      this.lines.push(`request time kind ${this.kindOf(request.time)}`);
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    this.lines.push(`event ${orderEvent.status} utc kind ${this.kindOf(orderEvent.utcTime)}`);
  }

  onEndOfAlgorithm(): void {
    for (const line of this.lines) this.log(line);
  }
}
