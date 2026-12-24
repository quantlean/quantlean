// The Algorithm Framework splits a strategy into pluggable models. LEAN's models are used directly; a custom model is a
// TypeScript class extending the framework base class (here an AlphaModel emitting insights from an RSI).

class RsiAlphaModel extends AlphaModel {
  private readonly rsiBySymbol = new Map<string, RelativeStrengthIndex>();
  private readonly period: number;

  constructor(period: number) {
    super();
    this.period = period;
    this.name = `RsiAlphaModel(${period})`;
  }

  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    const insights: Insight[] = [];
    for (const [key, rsi] of this.rsiBySymbol) {
      if (!rsi.isReady) continue;
      const symbol = algorithm.securities.get(key).symbol;
      if (rsi.current.value < 30) insights.push(Insight.price(symbol, TimeSpan.fromMinutes(30), InsightDirection.Up));
      else if (rsi.current.value > 70) insights.push(Insight.price(symbol, TimeSpan.fromMinutes(30), InsightDirection.Down));
    }
    return insights;
  }

  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges): void {
    for (const added of changes.addedSecurities) this.rsiBySymbol.set(added.symbol.toString(), algorithm.rsi(added.symbol, this.period, MovingAverageType.Wilders, Resolution.Minute));
    for (const removed of changes.removedSecurities) this.rsiBySymbol.delete(removed.symbol.toString());
  }
}

export class FrameworkStrategy extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Minute;

    const spy = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
    this.setUniverseSelection(new ManualUniverseSelectionModel([spy]));
    this.setAlpha(new CompositeAlphaModel(new EmaCrossAlphaModel(10, 30, Resolution.Minute), new RsiAlphaModel(14)));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));
    this.setWarmUp(TimeSpan.fromDays(1));
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) this.debug(`${this.time.toISOString()} fill ${orderEvent.fillQuantity} @ ${orderEvent.fillPrice}`);
  }

  onEndOfAlgorithm(): void {
    this.debug(`insights generated: ${this.insights.totalCount}, orders: ${this.transactions.ordersCount}`);
  }
}
