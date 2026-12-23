// Port of Algorithm.Python/BaseFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited).
import * as py from '../_prelude/py';

export class BaseFrameworkRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    let symbols: any;
    this.setStartDate(2014, 6, 1);
    this.setEndDate(2014, 6, 30);
    this.universeSettings.resolution = Resolution.Hour;
    this.universeSettings.dataNormalizationMode = DataNormalizationMode.Raw;
    symbols = py.list(["AAPL", "AIG", "BAC", "SPY"]).map((ticker: any) => QCSymbol.create(ticker, SecurityType.Equity, Market.USA));
    // Manually add AAPL and AIG when the algorithm starts
    this.setUniverseSelection(new ManualUniverseSelectionModel(py.slice(symbols, null, 2)));
    // At midnight, add all securities every day except on the last date
    // With this procedure, the Alpha Model will experience multiple universe changes
    this.addUniverseSelection(new ScheduledUniverseSelectionModel(this.dateRules.everyDay(), this.timeRules.midnight, (dt: any) => (dt < py.sub(this.endDate, py.timedelta({ days: 1 })) ? symbols : [])));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 31 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  onEndOfAlgorithm() {
    let insightsCount: any;
    insightsCount = py.len(this.insights.getInsights((insight: any) => insight.isActive(this.utcTime)));
    if (insightsCount !== 0) {
      throw Object.assign(new Error(`The number of active insights should be 0. Actual: ${insightsCount}`), { name: "AssertionError" });
    }
  }
}
