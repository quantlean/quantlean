// Port of Algorithm.Python/PearsonCorrelationPairsTradingAlphaModelFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PearsonCorrelationPairsTradingAlphaModelFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Framework algorithm that uses the PearsonCorrelationPairsTradingAlphaModel.
 * This model extends BasePairsTradingAlphaModel and uses Pearson correlation
 * to rank the pairs trading candidates and use the best candidate to trade.
 */
export class PearsonCorrelationPairsTradingAlphaModelFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    const symbols = py.list(["SPY", "AIG", "BAC", "IBM"]).map((ticker: any) => QCSymbol.create(ticker, SecurityType.Equity, Market.USA));
    // Manually add SPY and AIG when the algorithm starts
    this.setUniverseSelection(new ManualUniverseSelectionModel(py.slice(symbols, null, 2)));
    // At midnight, add all securities every day except on the last date
    // With this procedure, the Alpha Model will experience multiple universe changes
    this.addUniverseSelection(new ScheduledUniverseSelectionModel(this.dateRules.everyDay(), this.timeRules.midnight, (dt: any) => (py.day(dt) <= py.day(py.sub(this.endDate, py.timedelta({ days: 1 }))) ? symbols : [])));
    this.setAlpha(new PearsonCorrelationPairsTradingAlphaModel(252, Resolution.Daily));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  onEndOfAlgorithm() {
    const consolidatorCount = py.sum(py.gen(this.subscriptionManager.subscriptions, (s: any) => s.consolidators.count));
    if (consolidatorCount > 0) {
      throw Object.assign(new Error(`The number of consolidator should be zero. Actual: ${consolidatorCount}`), { name: "AssertionError" });
    }
  }
}
