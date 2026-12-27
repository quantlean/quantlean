// Brokerage models inside a backtest: Interactive Brokers refusing an order type for a security type, Coinbase in a cash
// account (no shorting, its fee model), a brokerage model written in TypeScript (rejecting orders over a size, a message
// to the algorithm), a message handler written in TypeScript, the default message handler, required free buying power.
class StrictBrokerageModel extends DefaultBrokerageModel {
  public seen: string[] = [];
  canSubmitOrder(security: Security, order: Order, message: BrokerageMessageEvent | null): [boolean, BrokerageMessageEvent | null] {
    this.seen.push(`${order.symbol.value}:${order.quantity}`);
    if (Math.abs(order.quantity) > 100) return [false, new BrokerageMessageEvent(BrokerageMessageType.Warning, 'TooLarge', `orders over 100 shares are refused (${order.quantity})`)];
    return [true, null];
  }
  canUpdateOrder(security: Security, order: Order, request: UpdateOrderRequest, message: BrokerageMessageEvent | null): [boolean, BrokerageMessageEvent | null] {
    return [false, new BrokerageMessageEvent(BrokerageMessageType.Warning, 'NoUpdates', 'this brokerage does not update orders')];
  }
  getFeeModel(security: Security): IFeeModel { return new ConstantFeeModel(2.5); }
}

class CountingMessageHandler {
  public messages: string[] = [];
  handleMessage(message: BrokerageMessageEvent): void { this.messages.push(`${BrokerageMessageType[message.type]}:${message.code}`); }
  handleOrder(eventArgs: NewBrokerageOrderNotificationEventArgs): boolean { return true; }
}

export class BrokerageModelsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private model!: StrictBrokerageModel;
  private handler = new CountingMessageHandler();
  private resting: OrderTicket | null = null;
  private checks: string[] = [];
  private stage = 0;
  private check(name: string, value: unknown): void { this.checks.push(`${name}=${value}`); }
  private attempt(fn: () => unknown): string { try { return `ok:${fn()}`; } catch (e) { return `error:${String((e as Error).message).split('\n')[0].slice(0, 120)}`; } }

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(1_000_000);
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    // LEAN's models by name: the Interactive Brokers model and its fee model
    this.setBrokerageModel(BrokerageName.InteractiveBrokersBrokerage, AccountType.Margin);
    this.check('ib', `${this.brokerageModel.constructor.name}|${this.securities.get(this.spy).feeModel.constructor.name}|${AccountType[this.brokerageModel.accountType]}|leverage=${this.securities.get(this.spy).leverage}|freeBuyingPower=${this.brokerageModel.requiredFreeBuyingPowerPercent}`);
    const ibOrder = new MarketOnCloseOrder(this.spy, 1, new Date(Date.UTC(2013, 9, 7, 10)));
    this.check('ibMoc', this.attempt(() => { const [ok, message] = this.brokerageModel.canSubmitOrder(this.securities.get(this.spy), ibOrder, null); return `${ok}:${message ? message.code : 'none'}`; }));
    // Coinbase as a cash account: equities are not supported, shorting is not allowed
    const coinbase = BrokerageModel.create(this.transactions, BrokerageName.Coinbase, AccountType.Cash);
    this.check('coinbase', this.attempt(() => { const [ok, message] = coinbase.canSubmitOrder(this.securities.get(this.spy), new MarketOrder(this.spy, 1, new Date(Date.UTC(2013, 9, 7, 10))), null); return `${coinbase.constructor.name}:${ok}:${message?.code}:${message?.message.slice(0, 60)}`; }));
    // the TypeScript model takes over, with the TypeScript message handler
    this.model = new StrictBrokerageModel(AccountType.Margin);
    this.setBrokerageModel(this.model);
    this.setBrokerageMessageHandler(this.handler);
    this.check('custom', `${this.brokerageModel.constructor.name}|${this.securities.get(this.spy).feeModel.constructor.name}|handler=${this.brokerageMessageHandler.constructor.name}`);
    this.addEquity('IBM', Resolution.Minute); // added after the model: gets the model's fee model through the initializer
    this.check('ibmFee', this.securities.get('IBM').feeModel.constructor.name);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0 && minute === 10 * 60) {
      this.stage = 1;
      const small = this.marketOrder(this.spy, 50);
      const large = this.marketOrder(this.spy, 150);
      this.check('small', `${OrderStatus[small.status]}:fee=${small.orderEvents.get(small.orderEvents.count - 1).orderFee.value.amount}`);
      this.check('large', `${OrderStatus[large.status]}:${OrderResponseErrorCode[large.submitRequest.response.errorCode]}:${String(large.submitRequest.response.errorMessage).slice(0, 120)}`);
      const resting = this.limitOrder(this.spy, 10, Math.round(data.bars.get(this.spy).close * 0.9 * 100) / 100);
      const fields = new UpdateOrderFields();
      fields.quantity = 20;
      const immediate = resting.update(fields);
      // update() does not wait: the response it returns is the queued request's; the brokerage model answers when the
      // transaction handler processes the queue at the end of the time step (read in onEndOfAlgorithm)
      this.resting = resting;
      this.check('updateImmediate', `${immediate.isError}:${OrderResponseErrorCode[immediate.errorCode]}`);
      const cancel = resting.cancel('after the update');
      this.check('cancelImmediate', `${cancel.isError}:${OrderResponseErrorCode[cancel.errorCode]}:${String(cancel.errorMessage).slice(0, 100)}`);
      this.check('seen', this.model.seen.join('|'));
      // brokerage messages reach the handler the algorithm installed (none come from a backtest on their own)
      this.brokerageMessageHandler.handleMessage(new BrokerageMessageEvent(BrokerageMessageType.Information, 'Manual', 'dispatched by the strategy'));
      const defaultHandler = new DefaultBrokerageMessageHandler(this);
      defaultHandler.handleMessage(new BrokerageMessageEvent(BrokerageMessageType.Warning, 'Manual', 'a warning through the default handler'));
      this.check('defaultHandler', defaultHandler.constructor.name);
    }
  }

  onBrokerageMessage(messageEvent: BrokerageMessageEvent): void { this.check('onBrokerageMessage', `${BrokerageMessageType[messageEvent.type]}:${messageEvent.code}`); }

  onEndOfAlgorithm(): void {
    const processed = this.resting!.updateRequests.get(0).response;
    this.check('updateProcessed', `${processed.isError}:${OrderResponseErrorCode[processed.errorCode]}:${String(processed.errorMessage).slice(0, 110)}:quantity=${this.resting!.quantity}:status=${OrderStatus[this.resting!.status]}`);
    const cancelled = this.resting!.cancelRequest;
    this.check('cancelProcessed', cancelled ? `${cancelled.response.isError}:${OrderResponseErrorCode[cancelled.response.errorCode]}:${String(cancelled.response.errorMessage).slice(0, 100)}` : 'none');
    this.check('handlerMessages', this.handler.messages.join('|') || 'none');
    for (const c of this.checks) this.debug(`check ${c}`);
  }
}
