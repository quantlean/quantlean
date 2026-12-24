// Port of Algorithm.Python/SectorWeightingFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SectorWeightingFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * This example algorithm defines its own custom coarse/fine fundamental selection model
 * with sector weighted portfolio.
 */
export class SectorWeightingFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2014, 4, 2);
    this.setEndDate(2014, 4, 6);
    this.setCash(100000);
    // set algorithm framework models
    this.setUniverseSelection(new FineFundamentalUniverseSelectionModel(this.selectCoarse.bind(this), this.selectFine.bind(this)));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new SectorWeightingPortfolioConstructionModel());
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(`Order event: ${orderEvent}. Holding value: ${py.getItem(this.securities, orderEvent.symbol).holdings.absoluteHoldingsValue}`);
    }
  }

  selectCoarse(coarse: any) {
    const tickers = (py.dateOf(this.time) < py.date(2014, 4, 4) ? ["AAPL", "AIG", "IBM"] : ["GOOG", "BAC", "SPY"]);
    return py.list(tickers).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
  }

  selectFine(fine: any) {
    return py.list(fine).map((f: any) => f.symbol);
  }
}
