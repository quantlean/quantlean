// Port of Algorithm.Python/ETFConstituentUniverseFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentUniverseFrameworkRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

let constituentData: any[] = [];

export class ETFConstituentAlphaModel extends AlphaModel {
  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges) {}

  // <summary>
  // Creates new insights based on constituent data and their weighting
  // in their respective ETF
  // </summary>
  update(algorithm: QCAlgorithm, data: Slice) {
    let insightDirection: any;
    const insights: any[] = [];
    for (const constituent of py.iter(constituentData)) {
      if ((!py.contains(data.bars, constituent.symbol) && !py.contains(data.quoteBars, constituent.symbol))) {
        continue;
      }
      insightDirection = ((constituent.weight != null && constituent.weight >= 0.01) ? InsightDirection.Up : InsightDirection.Down);
      insights.push(new Insight(algorithm.utcTime, constituent.symbol, py.timedelta({ days: 1 }), InsightType.Price, insightDirection, py.float((1 * py.int(insightDirection))), 1.0, undefined, py.float((constituent.weight == null ? 0 : constituent.weight))));
    }
    return insights;
  }
}

export class ETFConstituentPortfolioModel extends PortfolioConstructionModel {
  declare hasAdded: any;

  constructor() {
    super();
    this.hasAdded = false;
  }

  // <summary>
  // Securities changed, detects if we've got new additions to the universe
  // so that we don't try to trade every loop
  // </summary>
  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges) {
    this.hasAdded = py.len(changes.addedSecurities) !== 0;
  }

  // <summary>
  // Creates portfolio targets based on the insights provided to us by the alpha model.
  // Emits portfolio targets setting the quantity to the weight of the constituent
  // in its respective ETF.
  // </summary>
  createTargets(algorithm: QCAlgorithm, insights: any) {
    if (!this.hasAdded) {
      return [];
    }
    const finalInsights: any[] = [];
    for (const insight of py.iter(insights)) {
      finalInsights.push(new PortfolioTarget(insight.symbol, py.float((insight.weight == null ? 0 : insight.weight))));
      this.hasAdded = false;
    }
    return finalInsights;
  }
}

export class ETFConstituentExecutionModel extends ExecutionModel {
  // <summary>
  // Liquidates if constituents have been removed from the universe
  // </summary>
  onSecuritiesChanged(algorithm: QCAlgorithm, changes: SecurityChanges) {
    for (const change of py.iter(changes.removedSecurities)) {
      algorithm.liquidate(change.symbol);
    }
  }

  // <summary>
  // Creates orders for constituents that attempt to add
  // the weighting of the constituent in our portfolio. The
  // resulting algorithm portfolio weight might not be equal
  // to the leverage of the ETF (1x, 2x, 3x, etc.)
  // </summary>
  execute(algorithm: QCAlgorithm, targets: any) {
    for (const target of py.iter(targets)) {
      algorithm.setHoldings(target.symbol, target.quantity);
    }
  }
}

export class ETFConstituentUniverseFrameworkRegressionAlgorithm extends QCAlgorithm {
  // <summary>
  // Initializes the algorithm, setting up the framework classes and ETF constituent universe settings
  // </summary>
  initialize() {
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2021, 1, 31);
    this.setCash(100000);
    this.setAlpha(new ETFConstituentAlphaModel());
    this.setPortfolioConstruction(new ETFConstituentPortfolioModel());
    this.setExecution(new ETFConstituentExecutionModel());
    this.universeSettings.resolution = Resolution.Hour;
    const universe = this.addUniverse(this.universe.etf("SPY", this.universeSettings, this.filterEtfConstituents.bind(this)));
    const historicalData = py.flatten(this.history(universe, 1));
    if (py.len(historicalData) < 200) {
      throw Object.assign(new Error(`Unexpected universe DataCollection count ${py.len(historicalData)}! Expected > 200`), { name: "ValueError" });
    }
  }

  // <summary>
  // Filters ETF constituents
  // </summary>
  // <param name="constituents">ETF constituents</param>
  // <returns>ETF constituent Symbols that we want to include in the algorithm</returns>
  filterEtfConstituents(constituents: any) {
    const constituentDataLocal = py.list(constituents).filter((i: any) => (i.weight && i.weight >= 0.001)).map((i: any) => i);
    constituentData = py.list(constituentDataLocal);
    return py.list(constituentDataLocal).map((i: any) => i.symbol);
  }
}
