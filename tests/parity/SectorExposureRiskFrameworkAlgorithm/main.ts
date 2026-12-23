// Port of Algorithm.Python/SectorExposureRiskFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SectorExposureRiskFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * This example algorithm defines its own custom coarse/fine fundamental selection model
 * ### with equally weighted portfolio and a maximum sector exposure.
 */
export class SectorExposureRiskFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 7);
    this.setCash(100000);
    // set algorithm framework models
    this.setUniverseSelection(new FineFundamentalUniverseSelectionModel(this.selectCoarse.bind(this), this.selectFine.bind(this)));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.setRiskManagement(new MaximumSectorExposureRiskManagementModel());
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(`Order event: ${orderEvent}. Holding value: ${py.getItem(this.securities, orderEvent.symbol).holdings.absoluteHoldingsValue}`);
    }
  }

  selectCoarse(coarse: any) {
    const tickers = (py.dateOf(this.time) < py.date(2014, 4, 1) ? ["AAPL", "AIG", "IBM"] : ["GOOG", "BAC", "SPY"]);
    return py.list(tickers).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
  }

  selectFine(fine: any) {
    return py.list(fine).map((f: any) => f.symbol);
  }
}
