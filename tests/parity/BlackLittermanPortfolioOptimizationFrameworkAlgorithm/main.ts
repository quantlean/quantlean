// Port of Algorithm.Python/BlackLittermanPortfolioOptimizationFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BlackLittermanPortfolioOptimizationFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Black-Litterman Optimization algorithm. */
export class BlackLittermanPortfolioOptimizationFrameworkAlgorithm extends QCAlgorithm {
  declare _symbols: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Minute;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this._symbols = py.list(["AIG", "BAC", "IBM", "SPY"]).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
    const optimizer = new UnconstrainedMeanVariancePortfolioOptimizer();
    // set algorithm framework models
    this.setUniverseSelection(new CoarseFundamentalUniverseSelectionModel(this.coarseSelector.bind(this)));
    this.setAlpha(new HistoricalReturnsAlphaModel(undefined, Resolution.Daily));
    this.setPortfolioConstruction(new BlackLittermanOptimizationPortfolioConstructionModel(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, optimizer));
    this.setExecution(new ImmediateExecutionModel());
    this.setRiskManagement(new NullRiskManagementModel());
  }

  coarseSelector(coarse: any) {
    const last = (py.day(this.time) > 8 ? 3 : py.len(this._symbols));
    return py.slice(this._symbols, 0, last);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      this.debug(py.str(orderEvent));
    }
  }
}
