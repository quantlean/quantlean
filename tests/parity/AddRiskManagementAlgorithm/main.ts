// Port of Algorithm.Python/AddRiskManagementAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddRiskManagementAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template framework algorithm uses framework components to define the algorithm. */
export class AddRiskManagementAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    const symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA)];
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    // Both setting methods should work
    const riskModel = new CompositeRiskManagementModel(new MaximumDrawdownPercentPortfolio(0.02));
    riskModel.addRiskManagement(new MaximumUnrealizedProfitPercentPerSecurity(0.01));
    this.setRiskManagement(new MaximumDrawdownPercentPortfolio(0.02));
    this.addRiskManagement(new MaximumUnrealizedProfitPercentPerSecurity(0.01));
  }
}
