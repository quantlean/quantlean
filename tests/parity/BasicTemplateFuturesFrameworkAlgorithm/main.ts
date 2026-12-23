// Port of Algorithm.Python/BasicTemplateFuturesFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateFuturesFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.universeSettings.extendedMarketHours = this.getExtendedMarketHours();
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    // set framework models
    this.setUniverseSelection(new FrontMonthFutureUniverseSelectionModel(this.selectFutureChainSymbols.bind(this)));
    this.setAlpha(new ConstantFutureContractAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new SingleSharePortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  selectFutureChainSymbols(utcTime: any) {
    const newYorkTime = Extensions.convertFromUtc(utcTime, TimeZones.NewYork);
    if (py.dateOf(newYorkTime) < py.date(2013, 10, 9)) {
      return [QCSymbol.create(Futures.Indices.SP500EMini, SecurityType.Future, Market.CME)];
    } else {
      return [QCSymbol.create(Futures.Metals.Gold, SecurityType.Future, Market.COMEX)];
    }
    return null as any; // Python falls through to None
  }

  getExtendedMarketHours() {
    return false;
  }
}

/**
 * Creates futures chain universes that select the front month contract and runs a user
 * defined future_chain_symbol_selector every day to enable choosing different futures chains
 */
export class FrontMonthFutureUniverseSelectionModel extends FutureUniverseSelectionModel {
  constructor(selectFutureChainSymbols: any) {
    super(py.timedelta({ days: 1 }), selectFutureChainSymbols);
  }

  /** Defines the futures chain universe filter */
  filter(filter: any) {
    return filter.frontMonth().onlyApplyFilterAtMarketOpen();
  }
}

/** Implementation of a constant alpha model that only emits insights for future symbols */
export class ConstantFutureContractAlphaModel extends ConstantAlphaModel {
  constructor(_type: any, direction: any, period: any) {
    super(_type, direction, period);
  }

  shouldEmitInsight(utcTime: any, symbol: any) {
    if (symbol.securityType !== SecurityType.Future) {
      return false;
    }
    return super.shouldEmitInsight(utcTime, symbol);
  }
}

/** Portfolio construction model that sets target quantities to 1 for up insights and -1 for down insights */
export class SingleSharePortfolioConstructionModel extends PortfolioConstructionModel {
  createTargets(algorithm: any, insights: any) {
    const targets = [];
    for (const insight of py.iter(insights)) {
      targets.push(new PortfolioTarget(insight.symbol, insight.direction));
    }
    return targets;
  }
}
