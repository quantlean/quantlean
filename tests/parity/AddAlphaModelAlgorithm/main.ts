// Port of Algorithm.Python/AddAlphaModelAlgorithm.py: a user alpha model class extends the managed AlphaModel
export class AddAlphaModelAlgorithm extends QCAlgorithm {
  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);

    this.universeSettings.resolution = Resolution.Daily;

    const spy = QCSymbol.create('SPY', SecurityType.Equity, Market.USA);
    const fb = QCSymbol.create('FB', SecurityType.Equity, Market.USA);
    const ibm = QCSymbol.create('IBM', SecurityType.Equity, Market.USA);

    this.setUniverseSelection(new ManualUniverseSelectionModel([spy, fb, ibm]));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());

    this.addAlpha(new OneTimeAlphaModel(spy));
    this.addAlpha(new OneTimeAlphaModel(fb));
    this.addAlpha(new OneTimeAlphaModel(ibm));
  }
}

class OneTimeAlphaModel extends AlphaModel {
  private triggered = false;
  private readonly target: QCSymbol;

  constructor(target: QCSymbol) {
    super();
    this.target = target;
  }

  update(algorithm: QCAlgorithm, data: Slice): Insight[] {
    const insights: Insight[] = [];
    if (!this.triggered) {
      this.triggered = true;
      insights.push(Insight.price(this.target, Resolution.Daily, 1, InsightDirection.Down));
    }
    return insights;
  }
}
