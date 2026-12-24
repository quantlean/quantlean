// Port of Algorithm.Python/CompositeRiskManagementModelFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CompositeRiskManagementModelFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Showcases how to use the CompositeRiskManagementModel. */
export class CompositeRiskManagementModelFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("SPY", SecurityType.Equity, Market.USA)]));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    // define risk management model as a composite of several risk management models
    this.setRiskManagement(new CompositeRiskManagementModel(new MaximumUnrealizedProfitPercentPerSecurity(0.01), new MaximumDrawdownPercentPerSecurity(0.01)));
  }
}
