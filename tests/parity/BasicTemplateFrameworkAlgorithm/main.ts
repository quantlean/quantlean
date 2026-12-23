// Port of Algorithm.Python/BasicTemplateFrameworkAlgorithm.py
export class BasicTemplateFrameworkAlgorithm extends QCAlgorithm {
  initialize(): void {
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Minute;

    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);

    const symbols = [QCSymbol.create('SPY', SecurityType.Equity, Market.USA)];

    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, TimeSpan.fromMinutes(20), 0.025, null));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(Resolution.Daily));
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));

    this.debug(`numpy test >>> print numpy.pi: ${Math.PI}`);
  }

  onOrderEvent(orderEvent: OrderEvent): void {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(`Purchased Stock: ${orderEvent.symbol}`);
    }
  }
}
