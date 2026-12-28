// Python spellings on every kind of JS class the engine calls into, not only the algorithm's hooks: an indicator with
// compute_next_value, a consolidator with update and scan, an alpha model with on_securities_changed, a universe model with
// create_universes, a risk model with manage_risk, an execution model with execute, a fee model with get_order_fee (as a
// subclass and as a duck-typed plain class), a brokerage model with can_submit_order, custom data with get_source and
// reader, a security initializer with initialize, and a message handler with handle_message. Each counts its calls.
const calls = new Map<string, number>();
const hit = (name: string) => calls.set(name, (calls.get(name) ?? 0) + 1);

class SnakeAverage extends Indicator {
  private readonly values: number[] = [];
  constructor() { super('snakeAverage'); }
  get is_ready(): boolean { return this.values.length >= 3; }
  compute_next_value(input: IndicatorDataPoint): number { hit('indicator.compute_next_value'); this.values.push(input.value); if (this.values.length > 3) this.values.shift(); return this.values.reduce((a, b) => a + b, 0) / this.values.length; }
}

class SnakeConsolidator extends JsConsolidator {
  private working: TradeBar | null = null;
  constructor() { super(); this.inputType = TradeBar; this.outputType = TradeBar; }
  update(data: IBaseData): void { hit('consolidator.update'); const bar = data as TradeBar; if (!this.working) this.working = new TradeBar(bar.time, bar.symbol, bar.open, bar.high, bar.low, bar.close, bar.volume, TimeSpan.fromMinutes(30)); else this.working.update(bar.close, bar.close, bar.close, bar.volume, 0, 0); }
  scan(currentLocalTime: Date): void { hit('consolidator.scan'); if (this.working && currentLocalTime.getTime() >= this.working.endTime.getTime()) { this.on_data_consolidated(this.working); this.working = null; } }
  on_data_consolidated(bar: TradeBar): void { hit('consolidator.on_data_consolidated'); this.onDataConsolidated(bar); }
}

class SnakeAlpha extends AlphaModel {
  private symbols: QCSymbol[] = [];
  update(algorithm: QCAlgorithm, data: Slice): Insight[] { hit('alpha.update'); return algorithm.time.getUTCMinutes() === 0 ? this.symbols.filter((s) => data.bars.containsKey(s)).map((s) => Insight.price(s, TimeSpan.fromMinutes(30), InsightDirection.Up)) : []; }
  on_securities_changed(algorithm: QCAlgorithm, changes: SecurityChanges): void { hit('alpha.on_securities_changed'); for (const s of changes.addedSecurities) this.symbols.push(s.symbol); }
}

class SnakeUniverse extends UniverseSelectionModel {
  create_universes(algorithm: QCAlgorithm): Universe[] { hit('universe.create_universes'); return [...new ManualUniverseSelectionModel([QCSymbol.create('SPY', SecurityType.Equity, Market.USA)]).createUniverses(algorithm)]; }
}

class SnakeRisk extends RiskManagementModel {
  manage_risk(algorithm: QCAlgorithm, targets: IPortfolioTarget[]): IPortfolioTarget[] { hit('risk.manage_risk'); return []; }
}

class SnakeExecution extends ExecutionModel {
  private readonly immediate = new ImmediateExecutionModel();
  execute(algorithm: QCAlgorithm, targets: IPortfolioTarget[]): void { hit('execution.execute'); this.immediate.execute(algorithm, targets); }
  on_securities_changed(algorithm: QCAlgorithm, changes: SecurityChanges): void { hit('execution.on_securities_changed'); this.immediate.onSecuritiesChanged(algorithm, changes); }
}

class SnakeFee extends FeeModel {
  get_order_fee(parameters: OrderFeeParameters): OrderFee { hit('fee.get_order_fee'); return new OrderFee(new CashAmount(1.25, 'USD')); }
}

class DuckFee {
  get_order_fee(parameters: OrderFeeParameters): OrderFee { hit('duckFee.get_order_fee'); return new OrderFee(new CashAmount(2.5, 'USD')); }
}

class SnakeBrokerage extends DefaultBrokerageModel {
  can_submit_order(security: Security, order: Order, message: BrokerageMessageEvent | null): [boolean, BrokerageMessageEvent | null] { hit('brokerage.can_submit_order'); return [true, null]; }
  get_fee_model(security: Security): IFeeModel { hit('brokerage.get_fee_model'); return new SnakeFee(); }
}

class SnakeInitializer {
  initialize(security: Security): void { hit('initializer.initialize'); security.setLeverage(1); }
}

class SnakeHandler {
  handle_message(message: BrokerageMessageEvent): void { hit('handler.handle_message'); }
  handle_order(eventArgs: NewBrokerageOrderNotificationEventArgs): boolean { hit('handler.handle_order'); return true; }
}

class SnakeData extends JsData {
  declare level: number;
  get_source(config: SubscriptionDataConfig, date: Date, isLiveMode: boolean): SubscriptionDataSource { hit('data.get_source'); return new SubscriptionDataSource('snake/levels.csv', SubscriptionTransportMedium.ObjectStore, FileFormat.Csv); }
  reader(config: SubscriptionDataConfig, line: string, date: Date, isLiveMode: boolean): BaseData {
    hit('data.reader');
    if (!line || line.startsWith('time')) return null!;
    const [stamp, level] = line.split(',');
    const point = new SnakeData(); point.symbol = config.symbol; point.time = new Date(stamp); point.level = Number(level); point.value = point.level; return point;
  }
  default_resolution(): Resolution { hit('data.default_resolution'); return Resolution.Daily; }
}

export class PythonSpellingsWorkbench extends QCAlgorithm {
  private spy!: QCSymbol;
  private average = new SnakeAverage();
  private consolidated = 0;
  private points = 0;
  private spyFee = '';

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 8);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Minute;
    this.setBrokerageModel(new SnakeBrokerage(AccountType.Margin));
    // a user initializer replaces the brokerage model's in LEAN; the composite keeps both (the brokerage's models, then the user's leverage)
    this.setSecurityInitializer(new CompositeSecurityInitializer(new BrokerageModelSecurityInitializer(this.brokerageModel, SecuritySeeder.Null), new SnakeInitializer()));
    this.setBrokerageMessageHandler(new SnakeHandler() as unknown as IBrokerageMessageHandler); // a duck typed object with Python spellings: the typings want the camelCase names, the bridge takes both
    this.spy = this.addEquity('SPY', Resolution.Minute).symbol;
    this.securities.get(this.spy).feeModel = new DuckFee() as unknown as IFeeModel;
    this.objectStore.save('snake/levels.csv', 'time,level\n2013-10-07T00:00:00Z,1\n2013-10-08T00:00:00Z,2\n');
    this.addData(SnakeData, 'SNAKE');
    this.registerIndicator(this.spy, this.average, Resolution.Minute);
    const consolidator = new SnakeConsolidator();
    consolidator.dataConsolidated.add(() => { this.consolidated++; });
    this.subscriptionManager.addConsolidator(this.spy, consolidator);
    this.setUniverseSelection(new SnakeUniverse());
    this.setAlpha(new SnakeAlpha());
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setRiskManagement(new SnakeRisk());
    this.setExecution(new SnakeExecution());
  }

  on_data(data: Slice): void {
    hit('algorithm.on_data');
    for (const kvp of data.get(SnakeData)) { this.points++; }
    if (this.time.getUTCHours() === 10 && this.time.getUTCMinutes() === 30 && !this.spyFee) {
      const ticket = this.marketOrder('IBM', 1); // IBM is not in the universe: added by the ticker through the initializer and the brokerage model
      this.spyFee = `ibmFee=${this.securities.get('IBM').feeModel.constructor.name} spyFee=${this.securities.get(this.spy).feeModel.constructor.name} ticket=${OrderStatus[ticket.status]}`;
    }
  }

  on_order_event(orderEvent: OrderEvent): void { hit('algorithm.on_order_event'); }

  on_end_of_algorithm(): void {
    hit('algorithm.on_end_of_algorithm');
    // the handler the algorithm reads back is the user's own object, with the user's spelling
    (this.brokerageMessageHandler as unknown as SnakeHandler).handle_message(new BrokerageMessageEvent(BrokerageMessageType.Information, 'Manual', 'through the handler'));
    this.debug(`handler ${this.brokerageMessageHandler.constructor.name} sameObject=${this.brokerageMessageHandler === (this.brokerageMessageHandler as unknown)}`);
    for (const [k, v] of [...calls].sort()) this.debug(`call ${k}=${v}`);
    const fees = this.transactions.getOrders((o) => o.status === OrderStatus.Filled).toArray().map((o) => `${o.symbol.value}:${o.tag || '-'}`);
    this.debug(`state average=${this.average.isReady}:${this.average.is_ready}:${this.average.current.value.toFixed(2)} consolidated=${this.consolidated} points=${this.points} filled=${fees.length} ${this.spyFee} invested=${this.portfolio.invested} fees=${this.portfolio.totalFees}`);
  }
}
