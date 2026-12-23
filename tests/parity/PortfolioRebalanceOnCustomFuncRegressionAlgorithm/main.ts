// Port of Algorithm.Python/PortfolioRebalanceOnCustomFuncRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/PortfolioRebalanceOnCustomFuncRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class PortfolioRebalanceOnCustomFuncRegressionAlgorithm extends QCAlgorithm {
  declare lastRebalanceTime: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.setStartDate(2015, 1, 1);
    this.setEndDate(2018, 1, 1);
    this.settings.rebalancePortfolioOnInsightChanges = false;
    this.settings.rebalancePortfolioOnSecurityChanges = false;
    this.setUniverseSelection(new CustomUniverseSelectionModel("CustomUniverseSelectionModel", (time: any) => ["AAPL", "IBM", "FB", "SPY", "AIG", "BAC", "BNO"]));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, TimeSpan.fromMinutes(20), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(this.rebalanceFunction.bind(this)));
    this.setExecution(new ImmediateExecutionModel());
    this.lastRebalanceTime = this.startDate;
  }

  rebalanceFunction(time: any) {
    let deviation: any;
    let portfolioValuePerSecurity: any;
    let reservedBuyingPowerForCurrentPosition: any;
    if (py.weekday(time) !== 0) {
      return null;
    }
    if (py.eq(this.lastRebalanceTime, this.startDate)) {
      this.lastRebalanceTime = time;
      return time;
    }
    deviation = 0;
    const count = py.sum(py.list(py.values(this.securities)).filter((security: any) => security.invested).map((security: any) => 1));
    if (count > 0) {
      this.lastRebalanceTime = time;
      portfolioValuePerSecurity = (this.portfolio.totalPortfolioValue / count);
      for (const security of py.values(this.securities)) {
        if (!security.invested) {
          continue;
        }
        reservedBuyingPowerForCurrentPosition = (security.buyingPowerModel.getReservedBuyingPowerForPosition(new ReservedBuyingPowerForPositionParameters(security)).absoluteUsedBuyingPower * security.buyingPowerModel.getLeverage(security)); // see GH issue 4107
        // we sum up deviation for each security
        deviation += ((portfolioValuePerSecurity - reservedBuyingPowerForCurrentPosition) / portfolioValuePerSecurity);
      }
      // if securities are deviated 1.5% from their theoretical share of TotalPortfolioValue we rebalance
      if (deviation >= 0.015) {
        return time;
      }
    }
    return null;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Submitted) {
      if ((!py.eq(this.utcTime, this.lastRebalanceTime) || py.weekday(this.utcTime) !== 0)) {
        throw Object.assign(new Error(`${py.str(this.utcTime)} ${orderEvent.symbol}`), { name: "ValueError" });
      }
    }
  }
}
