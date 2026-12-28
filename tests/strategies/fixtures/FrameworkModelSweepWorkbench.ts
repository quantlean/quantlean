// LEAN's own framework models, every one of them at once: every alpha model in a composite, every risk model in a
// composite, and a portfolio construction and an execution model picked by a parameter so the test runs the sweep through
// each of them. Two equities over five minute days with the manual universe; the fixture reports how many insights the
// alphas emitted, which models produced orders and the final holdings, and that the strategy completed without a bridge
// failure. Models built from LEAN's optimizers (mean-variance, Black-Litterman, risk parity) run their math in wasm.
export class FrameworkModelSweepWorkbench extends QCAlgorithm {
  private insightCount = 0;
  private generated = 0;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(1_000_000);
    this.universeSettings.resolution = Resolution.Minute;
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create('SPY', SecurityType.Equity, Market.USA), QCSymbol.create('IBM', SecurityType.Equity, Market.USA)]));
    this.setAlpha(new CompositeAlphaModel(
      new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, TimeSpan.fromMinutes(30)),
      new EmaCrossAlphaModel(5, 20, Resolution.Minute),
      new MacdAlphaModel(12, 26, 9, MovingAverageType.Exponential, Resolution.Minute),
      new RsiAlphaModel(14, Resolution.Minute),
      new HistoricalReturnsAlphaModel(10, Resolution.Minute),
      new BasePairsTradingAlphaModel(30, Resolution.Minute, 1),
      new PearsonCorrelationPairsTradingAlphaModel(30, Resolution.Minute, 1, 0.5),
    ));
    const construction = this.getParameter('construction', 'EqualWeighting');
    const constructions: Record<string, () => IPortfolioConstructionModel> = {
      EqualWeighting: () => new EqualWeightingPortfolioConstructionModel(Resolution.Daily),
      InsightWeighting: () => new InsightWeightingPortfolioConstructionModel(Resolution.Daily),
      ConfidenceWeighted: () => new ConfidenceWeightedPortfolioConstructionModel(Resolution.Daily),
      AccumulativeInsight: () => new AccumulativeInsightPortfolioConstructionModel(Resolution.Daily, PortfolioBias.LongShort, 0.03),
      MeanVariance: () => new MeanVarianceOptimizationPortfolioConstructionModel(Resolution.Daily, PortfolioBias.LongShort, 1, 63, Resolution.Daily, 0.02),
      BlackLitterman: () => new BlackLittermanOptimizationPortfolioConstructionModel(Resolution.Daily, PortfolioBias.LongShort, 1, 63, Resolution.Daily, 0.0, 1.0, 2.5),
      RiskParity: () => new RiskParityPortfolioConstructionModel(Resolution.Daily, PortfolioBias.LongShort, 1, 252, Resolution.Daily),
      MeanReversion: () => new MeanReversionPortfolioConstructionModel(Resolution.Daily, PortfolioBias.LongShort, 1, 20, Resolution.Daily),
      Null: () => new NullPortfolioConstructionModel(),
    };
    this.setPortfolioConstruction(constructions[construction]());
    const execution = this.getParameter('execution', 'Immediate');
    const executions: Record<string, () => IExecutionModel> = {
      Immediate: () => new ImmediateExecutionModel(),
      StandardDeviation: () => new StandardDeviationExecutionModel(60, 2, Resolution.Minute),
      Vwap: () => new VolumeWeightedAveragePriceExecutionModel(),
      Spread: () => new SpreadExecutionModel(0.005),
      Null: () => new NullExecutionModel(),
    };
    this.setExecution(executions[execution]());
    this.setRiskManagement(new CompositeRiskManagementModel(
      new MaximumDrawdownPercentPerSecurity(0.05),
      new MaximumDrawdownPercentPortfolio(0.1),
      new MaximumUnrealizedProfitPercentPerSecurity(0.1),
      new TrailingStopRiskManagementModel(0.05),
      // MaximumSectorExposureRiskManagementModel wants a universe with fundamental data, in LEAN's words (see the test)
    ));
    if (this.getParameter('sector', 'no') === 'yes') this.addRiskManagement(new MaximumSectorExposureRiskManagementModel(0.5));
    this.insightsGenerated.add((algorithm: IAlgorithm, collection: GeneratedInsightsCollection) => { this.generated++; this.insightCount += collection.insights.length; });
    this.debug(`models alpha=${this.alpha.constructor.name} construction=${this.portfolioConstruction.constructor.name} execution=${this.execution.constructor.name} risk=${this.riskManagement.constructor.name} universe=${this.universeSelection.constructor.name}`);
  }

  onEndOfAlgorithm(): void {
    const filled = this.transactions.getOrders((o) => o.status === OrderStatus.Filled).toArray();
    this.debug(`end generated=${this.generated} insights=${this.insightCount} filled=${filled.length} invested=${this.portfolio.invested} securities=${this.securities.count} spy=${this.portfolio.get('SPY').quantity} ibm=${this.portfolio.get('IBM').quantity}`);
  }
}
