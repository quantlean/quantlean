// Port of Algorithm.Python/AddUniverseSelectionModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddUniverseSelectionModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddUniverseSelectionModelAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 8); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.universeSettings.resolution = Resolution.Daily;
    // set algorithm framework models
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("SPY", SecurityType.Equity, Market.USA)]));
    this.addUniverseSelection(new ManualUniverseSelectionModel([QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)]));
    this.addUniverseSelection(new ManualUniverseSelectionModel(QCSymbol.create("SPY", SecurityType.Equity, Market.USA), QCSymbol.create("FB", SecurityType.Equity, Market.USA)));
  }

  onEndOfAlgorithm() {
    if (this.universeManager.count !== 3) {
      throw Object.assign(new Error("Unexpected universe count"), { name: "ValueError" });
    }
    if (this.universeManager.activeSecurities.count !== 3) {
      throw Object.assign(new Error("Unexpected active securities"), { name: "ValueError" });
    }
  }
}
