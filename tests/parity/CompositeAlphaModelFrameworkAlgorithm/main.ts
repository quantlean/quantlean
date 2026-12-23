// Port of Algorithm.Python/CompositeAlphaModelFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CompositeAlphaModelFrameworkAlgorithm.cs.

/** Showcases how to use the CompositeAlphaModel. */
export class CompositeAlphaModelFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // even though we're using a framework algorithm, we can still add our securities
    // using the AddEquity/Forex/Crypto/etc methods and then pass them into a manual
    // universe selection model using securities.keys()
    this.addEquity("SPY");
    this.addEquity("IBM");
    this.addEquity("BAC");
    this.addEquity("AIG");
    // define a manual universe of all the securities we manually registered
    this.setUniverseSelection(new ManualUniverseSelectionModel());
    // define alpha model as a composite of the rsi and ema cross models
    this.setAlpha(new CompositeAlphaModel(new RsiAlphaModel(), new EmaCrossAlphaModel()));
    // default models for the rest
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }
}
