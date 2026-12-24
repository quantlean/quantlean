// Port of Algorithm.Python/MeanVarianceOptimizationFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MeanVarianceOptimizationFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Mean Variance Optimization algorithm. */
export class MeanVarianceOptimizationFrameworkAlgorithm extends QCAlgorithm {
  declare _symbols: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    this.settings.rebalancePortfolioOnInsightChanges = false;
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this._symbols = py.list(["AIG", "BAC", "IBM", "SPY"]).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
    // set algorithm framework models
    this.setUniverseSelection(new CoarseFundamentalUniverseSelectionModel(this.coarseSelector.bind(this)));
    this.setAlpha(new HistoricalReturnsAlphaModel(undefined, Resolution.Daily));
    this.setPortfolioConstruction(new MeanVarianceOptimizationPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  coarseSelector(coarse: any) {
    const last = (py.day(this.time) > 8 ? 3 : py.len(this._symbols));
    return py.slice(this._symbols, 0, last);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.log(py.str(orderEvent));
    }
  }
}
