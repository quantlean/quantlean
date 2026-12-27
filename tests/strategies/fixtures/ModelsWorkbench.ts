// Custom security models written in TypeScript: a fee model, a slippage model, a fill model, a buying power model and a
// security initializer that installs them; the brokerage model; a custom benchmark; a settlement delay. Logs what the models
// saw and did.

class TieredFeeModel extends FeeModel {
  public calls = 0;
  public readonly byOrder = new Map<string, number>();
  getOrderFee(parameters: OrderFeeParameters): OrderFee {
    this.calls++;
    const key = `${parameters.order.id}:${OrderStatus[parameters.order.status]}`;
    this.byOrder.set(key, (this.byOrder.get(key) ?? 0) + 1);
    const notional = parameters.security.price * parameters.order.absoluteQuantity;
    const fee = notional > 100_000 ? notional * 0.0001 : Math.max(2, notional * 0.0005);
    return new OrderFee(new CashAmount(Math.round(fee * 100) / 100, 'USD'));
  }
}

/** No base class for slippage in LEAN: a plain class implementing ISlippageModel (duck typed, like a Python class) */
class VolumeSlippage {
  public calls = 0;
  getSlippageApproximation(asset: Security, order: Order): number {
    this.calls++;
    const bar = asset.cache.getData(TradeBar);
    const volume = bar ? bar.volume : 0;
    if (volume <= 0) return 0;
    return asset.price * Math.min(0.001, order.absoluteQuantity / volume);
  }
}

class HalfFillModel extends FillModel {
  public partials = 0;
  private readonly remaining = new Map<number, number>();
  marketFill(asset: Security, order: MarketOrder): OrderEvent {
    const fill = super.marketFill(asset, order);
    if (order.absoluteQuantity < 100 || fill.status !== OrderStatus.Filled) return fill;
    // the first half fills now, the rest on the next bar (the engine keeps the order open and asks again)
    const left = this.remaining.get(order.id) ?? order.absoluteQuantity;
    const half = Math.floor(order.absoluteQuantity / 2);
    const quantity = Math.min(half, left);
    fill.fillQuantity = Math.sign(order.quantity) * quantity;
    if (left - quantity > 0) {
      fill.status = OrderStatus.PartiallyFilled;
      this.remaining.set(order.id, left - quantity);
      this.partials++;
    } else {
      this.remaining.delete(order.id);
    }
    return fill;
  }
}

class FixedLeverage extends SecurityMarginModel {
  public checks = 0;
  constructor() { super(4); }
  hasSufficientBuyingPowerForOrder(parameters: HasSufficientBuyingPowerForOrderParameters): HasSufficientBuyingPowerForOrderResult {
    this.checks++;
    if (parameters.order.absoluteQuantity > 5000) return parameters.insufficient('orders above 5000 shares are refused by the custom buying power model');
    return super.hasSufficientBuyingPowerForOrder(parameters);
  }
}

export class ModelsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private ibm!: QCSymbol;
  private readonly fee = new TieredFeeModel();
  private readonly slippage = new VolumeSlippage();
  private readonly fill = new HalfFillModel();
  private readonly margin = new FixedLeverage();
  private initialized: string[] = [];
  private stage = 0;
  private fills: string[] = [];

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 9);
    this.setCash(100000);
    this.setBrokerageModel(BrokerageName.Default, AccountType.Margin);
    this.setSecurityInitializer((security: Security) => {
      this.initialized.push(security.symbol.value);
      security.setFeeModel(this.fee);
      security.setSlippageModel(this.slippage);
      security.setFillModel(this.fill);
      security.setBuyingPowerModel(this.margin);
      security.settlementModel = new DelayedSettlementModel(1, TimeSpan.fromHours(8));
      security.setDataNormalizationMode(DataNormalizationMode.Raw);
    });
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.ibm = this.addEquity('IBM', Resolution.Minute).symbol;
    this.setBenchmark((time: Date) => 1000 + time.getUTCDate());
    this.debug(`initialized ${this.initialized.join(',')} leverage=${this.securities.get(this.spy).leverage} feeModel=${this.securities.get(this.spy).feeModel.constructor.name} normalization=${DataNormalizationMode[this.securities.get(this.spy).dataNormalizationMode]}`);
  }

  onData(data: Slice): void {
    if (!data.bars.containsKey(this.spy)) return;
    const minute = this.time.getUTCHours() * 60 + this.time.getUTCMinutes();
    if (this.stage === 0 && minute === 10 * 60) {
      this.stage = 1;
      this.marketOrder(this.spy, 200, false, 'two halves');
      const refused = this.marketOrder(this.ibm, 6000, false, 'too big');
      this.debug(`refused ticket status=${OrderStatus[refused.status]} response=${refused.submitRequest.response.errorMessage}`);
    } else if (this.stage === 1 && minute === 11 * 60) {
      this.stage = 2;
      this.marketOrder(this.ibm, 40, false, 'small');
    } else if (this.stage === 2 && this.time.getUTCDate() === 9 && minute === 10 * 60) {
      this.stage = 3;
      this.liquidate();
    }
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.PartiallyFilled || orderEvent.status === OrderStatus.Filled) {
      this.fills.push(`${orderEvent.orderId}:${OrderStatus[orderEvent.status]}:${orderEvent.fillQuantity}:${orderEvent.orderFee.value.amount}`);
    }
  }

  onEndOfAlgorithm(): void {
    const spy = this.securities.get(this.spy);
    this.debug(`end fills=${this.fills.join(' ')} feeCalls=${this.fee.calls} feeByOrder=${[...this.fee.byOrder].map(([k, v]) => `${k}=${v}`).join(',')} slippageCalls=${this.slippage.calls} partials=${this.fill.partials} marginChecks=${this.margin.checks} totalFees=${this.portfolio.totalFees.toFixed(2)} settledCash=${this.portfolio.cashBook.get('USD').amount.toFixed(2)} unsettled=${this.portfolio.unsettledCashBook.get('USD').amount.toFixed(2)} benchmark=${this.benchmark.evaluate(this.time)} spyFeeModel=${spy.feeModel.constructor.name}`);
  }
}
