// Port of Algorithm.Python/AccumulativeInsightPortfolioRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AccumulativeInsightPortfolioRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AccumulativeInsightPortfolioRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    const symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA)];
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, 0.25));
    this.setPortfolioConstruction(new AccumulativeInsightPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
  }

  onEndOfAlgorithm() {
    if ((this.portfolio.totalHoldingsValue > (this.portfolio.totalPortfolioValue * 0.06) || this.portfolio.totalHoldingsValue < (this.portfolio.totalPortfolioValue * 0.01))) {
      throw Object.assign(new Error(py.add("Unexpected Total Holdings Value: ", py.str(this.portfolio.totalHoldingsValue))), { name: "ValueError" });
    }
  }
}
