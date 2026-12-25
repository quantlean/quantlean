// Port of Algorithm.Python/MeanReversionPortfolioAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MeanReversionPortfolioAlgorithm.cs.
import * as py from '../_prelude/py';

/** Example algorithm of using MeanReversionPortfolioConstructionModel */
export class MeanReversionPortfolioAlgorithm extends QCAlgorithm {
  declare _symbols: any;

  initialize() {
    this.setStartDate(2020, 9, 1);
    this.setEndDate(2021, 2, 28);
    this.setCash(100000);
    this.setSecurityInitializer((security: any) => security.setMarketPrice(this.getLastKnownPrice(security)));
    // Subscribe to data of the selected stocks
    this._symbols = py.list(["SPY", "AAPL"]).map((ticker: any) => this.addEquity(ticker, Resolution.Daily).symbol);
    this.addAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new MeanReversionPortfolioConstructionModel());
  }
}
