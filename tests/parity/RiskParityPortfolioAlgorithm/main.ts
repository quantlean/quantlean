// Port of Algorithm.Python/RiskParityPortfolioAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RiskParityPortfolioAlgorithm.cs.
import * as py from '../_prelude/py';

/** Example algorithm of using RiskParityPortfolioConstructionModel */
export class RiskParityPortfolioAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2021, 2, 21); // Set Start Date
    this.setEndDate(2021, 3, 30);
    this.setCash(100000); // Set Strategy Cash
    this.setSecurityInitializer((security: any) => security.setMarketPrice(this.getLastKnownPrice(security)));
    this.addEquity("SPY", Resolution.Daily);
    this.addEquity("AAPL", Resolution.Daily);
    this.addAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new RiskParityPortfolioConstructionModel());
  }
}
