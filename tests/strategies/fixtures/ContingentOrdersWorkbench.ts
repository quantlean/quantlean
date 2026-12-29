// Contingent orders the way a user composes them: the bracketOrder helper (OTOCO), a limit entry bracket through the order
// factory, a take profit that triggers another order, canceling a parent (children go too) and a sibling (the pair goes),
// an OCO pair after a market entry, an update of a working child, and the state of every contingency link. Steps are taken
// one minute apart; the last line summarizes orders, fills and the contingency bookkeeping so that live and backtest compare.
export class ContingentOrdersWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private step = 0;
  private tickets: OrderTicket[] = [];
  private events: string[] = [];
  private lines: string[] = [];
  private lastMinute = -1;
  private lastLimit = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
  }

  private describe(t: OrderTicket): string {
    const c = t.contingency;
    const links = c ? [...c.links].map((l) => `${ContingencyType[l.type]}${l.role === null ? '' : '/' + ContingencyRole[l.role]}${l.triggered ? '!' : ''}`).sort().join('+') : '-';
    return `${OrderType[t.orderType]}:${t.quantity}:${OrderStatus[t.status]}:${c ? `${c.count}:${c.isWaitingForTrigger ? 'waiting' : 'live'}:${links}` : 'none'}`;
  }

  private snapshot(label: string): void { this.lines.push(`${label} ${this.tickets.map((t) => this.describe(t)).join(' ')}`); }

  onData(slice: Slice): void {
    if (!slice.bars.containsKey(this.spy)) return;
    const minute = this.time.getUTCMinutes();
    if (minute === this.lastMinute) return;
    this.lastMinute = minute;
    const price = this.securities.get(this.spy).price;
    const r = (p: number) => Math.round(p * 100) / 100;
    const f = this.orderFactory;
    switch (this.step) {
      case 0: // a market entry bracket through the helper: entry fills at once, the children are triggered and working
        this.tickets = [...this.bracketOrder(this.spy, 100, r(price * 1.05), r(price * 0.95), null, false, 'bracket')];
        this.snapshot('bracket');
        break;
      case 1: // a limit entry far from the market with a bracket: the children wait for the trigger
        this.tickets = [...this.order(f.limitOrder(this.spy, 100, r(price * 0.9)).bracket(r(price * 1.1), r(price * 0.8)))];
        this.snapshot('limitBracket');
        break;
      case 2: // canceling the parent cancels the waiting children
        this.lines.push(`cancelParent ${this.tickets[0].cancel('parent out').isSuccess}`);
        break;
      case 3:
        this.snapshot('afterCancelParent');
        // a take profit which triggers another order, and an OCO with the stop
        const takeProfit = f.limitOrder(this.spy, -100, r(price * 1.1)).triggers(f.marketOrder(this.spy, 10));
        const stopLoss = f.stopMarketOrder(this.spy, -100, r(price * 0.8));
        this.tickets = [...this.order(f.limitOrder(this.spy, 100, r(price * 0.9)).triggers(f.oneCancelsOther(takeProfit, stopLoss)))];
        this.snapshot('chain');
        break;
      case 4: // canceling a held sibling cancels the pair (and what the take profit would trigger), the parent keeps working
        this.lines.push(`cancelSibling ${this.tickets[1].cancel('sibling out').isSuccess}`);
        break;
      case 5:
        this.snapshot('afterCancelSibling');
        this.tickets[0].cancel();
        break;
      case 6: // an OCO pair after a market entry, then an update of the working limit
        this.snapshot('afterCancelAll');
        this.marketOrder(this.spy, 100);
        this.tickets = [...this.oneCancelsOtherOrder([f.limitOrder(this.spy, -200, r(price * 1.1)), f.stopMarketOrder(this.spy, -200, r(price * 0.9))])];
        this.snapshot('oco');
        break;
      case 7: {
        this.lastLimit = r(price * 1.2);
        const fields = new UpdateOrderFields(); fields.limitPrice = this.lastLimit; fields.tag = 'moved';
        const response = this.tickets[0].update(fields);
        this.lines.push(`updateOco ${response.isSuccess} applied=${this.tickets[0].get(OrderField.LimitPrice) === this.lastLimit} tag=${this.tickets[0].tag} updates=${this.tickets[0].updateRequests.count} sibling=${OrderStatus[this.tickets[1].status]}`);
        break;
      }
      case 8: // the update was processed by the handler on the step after the request
        this.lines.push(`updateOcoNext applied=${this.tickets[0].get(OrderField.LimitPrice) === this.lastLimit} tag=${this.tickets[0].tag} status=${OrderStatus[this.tickets[0].status]}`);
        // the stop leg fires by itself once the price is reached: pull it to the market, the limit sibling must go
        this.tickets[1].updateStopPrice(r(price * 1.01));
        break;
      case 9:
        this.snapshot('afterStopHit');
        this.lines.push(`open ${this.transactions.getOpenOrders().count} invested=${this.portfolio.invested} holdings=${this.portfolio.get(this.spy).quantity}`);
        this.liquidate();
        break;
      default:
        return;
    }
    this.step++;
  }

  onOrderEvent(e: OrderEvent): void {
    if (e.status === OrderStatus.Filled || e.status === OrderStatus.Canceled || e.status === OrderStatus.Invalid) {
      this.events.push(`${OrderStatus[e.status]} ${OrderType[this.transactions.getOrderById(e.orderId).type]} ${e.fillQuantity}${e.message && /Contingent/.test(e.message) ? ' ' + e.message.replace(/\d+/g, 'N').slice(0, 60) : ''}`);
    }
  }

  onEndOfAlgorithm(): void {
    for (const l of this.lines) this.debug(`step ${l}`);
    this.events.forEach((e, i) => this.debug(`event ${i + 1} ${e}`)); // numbered: a backtest drops a debug line equal to the previous one
    const orders = [...this.transactions.getOrders()];
    this.debug(`end steps=${this.step} orders=${orders.length} filled=${orders.filter((o) => o.status === OrderStatus.Filled).length} canceled=${orders.filter((o) => o.status === OrderStatus.Canceled).length} contingent=${orders.filter((o) => o.contingency !== null && o.contingency !== undefined).length} holdings=${this.portfolio.get(this.spy).quantity}`);
  }
}
