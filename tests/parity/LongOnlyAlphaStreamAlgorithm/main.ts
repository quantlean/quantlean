// Port of Algorithm.Python/LongOnlyAlphaStreamAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/LongOnlyAlphaStreamAlgorithm.cs.
import * as py from '../_prelude/py';

export class LongOnlyAlphaStreamAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    // 2. Required: Alpha Streams Models:
    this.setBrokerageModel(BrokerageName.AlphaStreams);
    // 3. Required: Significant AUM Capacity
    this.setCash(1000000);
    // Only SPY will be traded
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(Resolution.Daily, PortfolioBias.Long));
    this.setExecution(new ImmediateExecutionModel());
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    // Set algorithm framework models
    this.setUniverseSelection(new ManualUniverseSelectionModel(py.list(["SPY", "IBM"]).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA))));
  }

  onData(slice: Slice) {
    if (this.portfolio.invested) {
      return;
    }
    this.emitInsights(...[Insight.price("SPY", py.timedelta({ days: 1 }), InsightDirection.Up), Insight.price("IBM", py.timedelta({ days: 1 }), InsightDirection.Down)]);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status === OrderStatus.Filled) {
      if (py.getItem(this.securities, orderEvent.symbol).holdings.isShort) {
        throw Object.assign(new Error("Invalid position, should not be short"), { name: "ValueError" });
      }
      this.debug(py.str(orderEvent));
    }
  }
}
