// Port of Algorithm.Python/PortfolioRebalanceOnDateRulesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PortfolioRebalanceOnDateRulesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class PortfolioRebalanceOnDateRulesRegressionAlgorithm extends QCAlgorithm {
  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    // let's use 0 minimum order margin percentage so we can assert trades are only submitted immediately after rebalance on Wednesday
    // if not, due to TPV variations happening every day we might not cross the minimum on wednesday but yes another day of the week
    this.settings.minimumOrderMarginPortfolioPercentage = 0;
    this.setStartDate(2015, 1, 1);
    this.setEndDate(2017, 1, 1);
    this.settings.rebalancePortfolioOnInsightChanges = false;
    this.settings.rebalancePortfolioOnSecurityChanges = false;
    this.setUniverseSelection(new CustomUniverseSelectionModel("CustomUniverseSelectionModel", (time: any) => ["AAPL", "IBM", "FB", "SPY"]));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, TimeSpan.fromMinutes(20), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(this.dateRules.every(DayOfWeek.Wednesday)));
    this.setExecution(new ImmediateExecutionModel());
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Submitted) {
      this.debug(py.str(orderEvent));
      if (py.weekday(this.utcTime) !== 2) {
        throw Object.assign(new Error(py.add(py.add(py.add(py.add(py.str(this.utcTime), " "), py.str(orderEvent.symbol)), " "), py.str(py.weekday(this.utcTime)))), { name: "ValueError" });
      }
    }
  }
}
