// Port of Algorithm.Python/BasicTemplateOptionsFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateOptionsFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

export class BasicTemplateOptionsFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 9);
    this.setCash(100000);
    // set framework models
    this.setUniverseSelection(new EarliestExpiringWeeklyAtTheMoneyPutOptionUniverseSelectionModel(this.selectOptionChainSymbols.bind(this)));
    this.setAlpha(new ConstantOptionContractAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ hours: 0.5 })));
    this.setPortfolioConstruction(new SingleSharePortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  selectOptionChainSymbols(utcTime: any) {
    const newYorkTime = Extensions.convertFromUtc(utcTime, TimeZones.NewYork);
    const ticker = (py.dateOf(newYorkTime) < py.date(2014, 6, 6) ? "TWX" : "AAPL");
    return [QCSymbol.create(ticker, SecurityType.Option, Market.USA, `?${ticker}`)];
  }
}

/**
 * Creates option chain universes that select only the earliest expiry ATM weekly put contract
 * and runs a user defined option_chain_symbol_selector every day to enable choosing different option chains
 */
export class EarliestExpiringWeeklyAtTheMoneyPutOptionUniverseSelectionModel extends OptionUniverseSelectionModel {
  constructor(selectOptionChainSymbols: any) {
    super(py.timedelta({ days: 1 }), selectOptionChainSymbols);
  }

  /** Defines the option chain universe filter */
  filter(filter: OptionFilterUniverse) {
    return filter.strikes(+1, +1).expiration(0, 7).weeklysOnly().putsOnly().onlyApplyFilterAtMarketOpen();
  }
}

/** Implementation of a constant alpha model that only emits insights for option symbols */
export class ConstantOptionContractAlphaModel extends ConstantAlphaModel {
  constructor(type: any, direction: any, period: any) {
    super(type, direction, period);
  }

  shouldEmitInsight(utcTime: Date, symbol: QCSymbol) {
    if (symbol.securityType !== SecurityType.Option) {
      return false;
    }
    return super.shouldEmitInsight(utcTime, symbol);
  }
}

/** Portfolio construction model that sets target quantities to 1 for up insights and -1 for down insights */
export class SingleSharePortfolioConstructionModel extends PortfolioConstructionModel {
  createTargets(algorithm: QCAlgorithm, insights: Insight[]) {
    const targets = [];
    for (const insight of py.iter(insights)) {
      targets.push(new PortfolioTarget(insight.symbol, insight.direction));
    }
    return targets;
  }
}
