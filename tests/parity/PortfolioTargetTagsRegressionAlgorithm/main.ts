// Port of Algorithm.Python/PortfolioTargetTagsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PortfolioTargetTagsRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Algorithm demonstrating the portfolio target tags usage */
export class PortfolioTargetTagsRegressionAlgorithm extends QCAlgorithm {
  declare targetTagsChecked: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this.universeSettings.resolution = Resolution.Minute;
    const symbols = [QCSymbol.create("SPY", SecurityType.Equity, Market.USA)];
    // set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(symbols));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new CustomPortfolioConstructionModel());
    this.setRiskManagement(new CustomRiskManagementModel());
    this.setExecution(new CustomExecutionModel(this.setTargetTagsChecked.bind(this)));
    this.targetTagsChecked = false;
  }

  setTargetTagsChecked() {
    this.targetTagsChecked = true;
  }

  onEndOfAlgorithm() {
    if (!this.targetTagsChecked) {
      throw Object.assign(new Error("The portfolio targets tag were not checked"), { name: "AssertionError" });
    }
  }
}

export class CustomPortfolioConstructionModel extends EqualWeightingPortfolioConstructionModel {
  constructor() {
    super(Resolution.Daily);
  }

  createTargets(algorithm: QCAlgorithm, insights: Iterable<Insight>) {
    const targets = super.createTargets(algorithm, insights);
    return CustomPortfolioConstructionModel.addPPortfolioTargetsTags(targets);
  }

  static generatePortfolioTargetTag(target: IPortfolioTarget) {
    return `Portfolio target tag: ${target.symbol} - ${py.fmt(target.quantity, "g")}`;
  }

  static addPPortfolioTargetsTags(targets: any) {
    return py.list(targets).map((target: any) => new PortfolioTarget(target.symbol, target.quantity, CustomPortfolioConstructionModel.generatePortfolioTargetTag(target)));
  }
}

export class CustomRiskManagementModel extends MaximumDrawdownPercentPerSecurity {
  constructor() {
    super(0.01);
  }

  manageRisk(algorithm: QCAlgorithm, targets: Iterable<IPortfolioTarget>) {
    const riskManagedTargets = super.manageRisk(algorithm, targets);
    return CustomPortfolioConstructionModel.addPPortfolioTargetsTags(riskManagedTargets);
  }
}

export class CustomExecutionModel extends ImmediateExecutionModel {
  declare targetsTagCheckedCallback: any;

  constructor(targetsTagCheckedCallback: (...args: any[]) => any) {
    super();
    this.targetsTagCheckedCallback = targetsTagCheckedCallback;
  }

  execute(algorithm: QCAlgorithm, targets: Iterable<IPortfolioTarget>) {
    let expectedTag: any;
    if (py.len(targets) > 0) {
      this.targetsTagCheckedCallback();
    }
    for (const target of py.iter(targets)) {
      expectedTag = CustomPortfolioConstructionModel.generatePortfolioTargetTag(target);
      if (!py.eq(target.tag, expectedTag)) {
        throw Object.assign(new Error(`Unexpected portfolio target tag: ${target.tag} - Expected: ${expectedTag}`), { name: "AssertionError" });
      }
    }
    super.execute(algorithm, targets);
  }
}
