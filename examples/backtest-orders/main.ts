// Market, limit, stop market, stop limit, market-on-open and market-on-close orders; order tickets to update or cancel
// open orders; onOrderEvent for the life cycle. Set a breakpoint in onOrderEvent and run with --debug inspector.
export class OrderTypes extends QCAlgorithm {
  private spy!: QCSymbol;
  private limitTicket: OrderTicket | null = null;
  private stopTicket: OrderTicket | null = null;
  private day = 0;
  private lastDate = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage, AccountType.Margin); // fees and fill rules of a real broker
  }

  onData(data: Slice): void {
    const bar = data.bars.get(this.spy);
    if (!bar) return;
    const date = this.time.toISOString().slice(0, 10);
    if (date !== this.lastDate) { this.lastDate = date; this.day++; this.onNewDay(bar); }

    // a limit order placed far from the market is updated towards it and finally cancelled
    if (this.limitTicket && this.limitTicket.status === OrderStatus.Submitted && this.time.getUTCHours() === 15) {
      const fields = new UpdateOrderFields();
      fields.limitPrice = Math.round(bar.close * 0.995 * 100) / 100;
      fields.tag = 'moved closer';
      this.limitTicket.update(fields);
    }
    if (this.limitTicket && this.limitTicket.status === OrderStatus.Submitted && this.time.getUTCHours() === 19) {
      this.limitTicket.cancel('end of session');
      this.limitTicket = null;
    }
  }

  private onNewDay(bar: TradeBar): void {
    switch (this.day) {
      case 1:
        this.marketOrder(this.spy, 100, false, 'day 1 market');
        this.limitTicket = this.limitOrder(this.spy, 50, Math.round(bar.close * 0.98 * 100) / 100, false, 'day 1 limit') as unknown as OrderTicket;
        break;
      case 2:
        this.stopTicket = this.stopMarketOrder(this.spy, -50, Math.round(bar.close * 0.99 * 100) / 100, false, 'day 2 stop') as unknown as OrderTicket;
        this.stopLimitOrder(this.spy, 25, Math.round(bar.close * 1.01 * 100) / 100, Math.round(bar.close * 1.012 * 100) / 100, false, 'day 2 stop limit');
        break;
      case 3:
        this.marketOnCloseOrder(this.spy, -25, false, 'day 3 MOC');
        break;
      case 4:
        this.marketOnOpenOrder(this.spy, 20, false, 'day 4 MOO (fills next open)');
        break;
      default:
        this.liquidate(this.spy, 'last day');
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    const order = this.transactions.getOrderById(orderEvent.orderId);
    this.debug(`${this.time.toISOString()} order ${orderEvent.orderId} ${OrderType[order.type]} ${OrderStatus[orderEvent.status]} qty=${orderEvent.fillQuantity} @ ${orderEvent.fillPrice} fee=${orderEvent.orderFee.value.amount} tag="${order.tag}"`);
  }

  onEndOfAlgorithm(): void {
    const open = [...this.transactions.getOpenOrders()];
    this.debug(`orders: ${this.transactions.ordersCount}, still open: ${open.length}, position: ${this.portfolio.get(this.spy).quantity}`);
  }
}
