// Port of Algorithm.Python/InsightScoringRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/InsightScoringRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Regression algorithm showing how to define a custom insight evaluator */
export class InsightScoringRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    const symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA)];
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(Resolution.Daily));
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));
    // we specify a custom insight evaluator
    this.insights.setInsightScoreFunction(new CustomInsightScoreFunction(this.securities));
  }

  onEndOfAlgorithm() {
    const allInsights = this.insights.getInsights((insight: any) => true);
    if ((py.len(allInsights) !== 100 || py.len(this.insights.getInsights()) !== 100)) {
      throw Object.assign(new Error(`Unexpected insight count found ${allInsights.count}`), { name: "ValueError" });
    }
    if (py.sum(py.gen(allInsights, (insight: any) => 1, (insight: any) => ((insight.score.magnitude === 0 || insight.score.direction === 0)))) < 5) {
      throw Object.assign(new Error(`Insights not scored!`), { name: "ValueError" });
    }
    if (py.sum(py.gen(allInsights, (insight: any) => 1, (insight: any) => (insight.score.isFinalScore))) < 99) {
      throw Object.assign(new Error(`Insights not finalized!`), { name: "ValueError" });
    }
  }
}

export class CustomInsightScoreFunction {
  declare _openInsights: any;
  declare _securities: any;

  constructor(securities: any) {
    this._securities = securities;
    this._openInsights = new Map<any, any>();
  }

  score(insightManager: any, utcTime: any) {
    let security: any;
    let score: any;
    const openInsights = insightManager.getActiveInsights(utcTime);
    for (const insight of py.iter(openInsights)) {
      py.setItem(this._openInsights, insight.id, insight);
    }
    const toRemove = [];
    for (const openInsight of py.values(this._openInsights)) {
      security = py.getItem(this._securities, openInsight.symbol);
      openInsight.referenceValueFinal = security.price;
      score = (openInsight.referenceValueFinal - openInsight.referenceValue);
      openInsight.score.setScore(InsightScoreType.Direction, score, utcTime);
      openInsight.score.setScore(InsightScoreType.Magnitude, (score * 2), utcTime);
      openInsight.estimatedValue = (score * 100);
      if (py.truthy(openInsight.isExpired(utcTime))) {
        openInsight.score.finalize(utcTime);
        toRemove.push(openInsight);
      }
    }
    // clean up
    for (const insightToRemove of toRemove) {
      py.pop(this._openInsights, insightToRemove.id);
    }
  }
}
