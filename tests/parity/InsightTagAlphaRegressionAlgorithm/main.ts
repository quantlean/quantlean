// Port of Algorithm.Python/InsightTagAlphaRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/InsightTagAlphaRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class InsightTagAlphaRegressionAlgorithm extends QCAlgorithm {
  declare _symbolsWithGeneratedInsights: any;
  declare fb: any;
  declare ibm: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    this.spy = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this.fb = QCSymbol.create("FB", SecurityType.Equity, Market.USA);
    this.ibm = QCSymbol.create("IBM", SecurityType.Equity, Market.USA);
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel([this.spy, this.fb, this.ibm]));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.addAlpha(new OneTimeAlphaModel(this.spy));
    this.addAlpha(new OneTimeAlphaModel(this.fb));
    this.addAlpha(new OneTimeAlphaModel(this.ibm));
    this.insightsGenerated.add(this.onInsightsGeneratedVerifier.bind(this));
    this._symbolsWithGeneratedInsights = [];
  }

  onInsightsGeneratedVerifier(algorithm: IAlgorithm, insightsCollection: GeneratedInsightsCollection): void {
    for (const insight of py.iter(insightsCollection.insights)) {
      if (!py.eq(insight.tag, OneTimeAlphaModel.generateInsightTag(insight.symbol))) {
        throw Object.assign(new Error("Unexpected insight tag was emitted"), { name: "AssertionError" });
      }
      this._symbolsWithGeneratedInsights.push(insight.symbol);
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this._symbolsWithGeneratedInsights) !== 3) {
      throw Object.assign(new Error("Unexpected number of symbols with generated insights"), { name: "AssertionError" });
    }
    if (!(py.contains(this._symbolsWithGeneratedInsights, this.spy))) {
      throw Object.assign(new Error("SPY symbol was not found in symbols with generated insights"), { name: "AssertionError" });
    }
    if (!(py.contains(this._symbolsWithGeneratedInsights, this.fb))) {
      throw Object.assign(new Error("FB symbol was not found in symbols with generated insights"), { name: "AssertionError" });
    }
    if (!(py.contains(this._symbolsWithGeneratedInsights, this.ibm))) {
      throw Object.assign(new Error("IBM symbol was not found in symbols with generated insights"), { name: "AssertionError" });
    }
  }
}

export class OneTimeAlphaModel extends AlphaModel {
  declare _symbol: any;
  declare triggered: any;

  constructor(symbol: any) {
    super();
    this._symbol = symbol;
    this.triggered = false;
  }

  update(algorithm: QCAlgorithm, data: Slice) {
    const insights = [];
    if (!this.triggered) {
      this.triggered = true;
      insights.push(Insight.price(this._symbol, Resolution.Daily, 1, InsightDirection.Down, undefined, undefined, undefined, undefined, OneTimeAlphaModel.generateInsightTag(this._symbol)));
    }
    return insights;
  }

  static generateInsightTag(symbol: QCSymbol) {
    return `Insight generated for ${symbol}`;
  }
}
