// Port of Algorithm.Python/ExecutionModelOrderEventsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ExecutionModelOrderEventsRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ExecutionModelOrderEventsRegressionAlgorithm extends QCAlgorithm {
  declare _executionModel: any;
  declare _orderEvents: any;

  initialize() {
    this._orderEvents = [];
    this.universeSettings.resolution = Resolution.Minute;
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.setUniverseSelection(new ManualUniverseSelectionModel(QCSymbol.create("SPY", SecurityType.Equity, Market.USA)));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ minutes: 20 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel(Resolution.Daily));
    this._executionModel = new CustomImmediateExecutionModel();
    this.setExecution(this._executionModel);
    this.setRiskManagement(new MaximumDrawdownPercentPerSecurity(0.01));
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this._orderEvents.push(orderEvent);
  }

  onEndOfAlgorithm() {
    if (py.len(this._executionModel.orderEvents) !== py.len(this._orderEvents)) {
      throw new Error(`Order events count mismatch. Execution model: ${py.len(this._executionModel.orderEvents)}, Algorithm: ${py.len(this._orderEvents)}`);
    }
    for (const [i, [modelEvent, algoEvent]] of py.enumerate(py.zip(this._executionModel.orderEvents, this._orderEvents))) {
      if ((!py.eq(modelEvent.id, algoEvent.id) || !py.eq(modelEvent.orderId, algoEvent.orderId) || !py.eq(modelEvent.status, algoEvent.status))) {
        throw new Error(`Order event mismatch at index ${i}. Execution model: ${modelEvent}, Algorithm: ${algoEvent}`);
      }
    }
  }
}

export class CustomImmediateExecutionModel extends ExecutionModel {
  declare _orderTickets: any;
  declare _targetsCollection: any;
  declare orderEvents: any;

  constructor() {
    super();
    this._targetsCollection = new PortfolioTargetCollection();
    this._orderTickets = new Map<any, any>();
    this.orderEvents = [];
  }

  execute(algorithm: QCAlgorithm, targets: IPortfolioTarget[]) {
    let security: any;
    let quantity: any;
    let ticket: any;
    this._targetsCollection.addRange(targets);
    if (!this._targetsCollection.isEmpty) {
      for (const target of this._targetsCollection.orderByMarginImpact(algorithm)) {
        security = py.getItem(algorithm.securities, target.symbol);
        // calculate remaining quantity to be ordered
        quantity = OrderSizing.getUnorderedQuantity(algorithm, target, security, true);
        if ((quantity !== 0 && py.truthy(BuyingPowerModelExtensions.aboveMinimumOrderMarginPortfolioPercentage(security.buyingPowerModel, security, quantity, algorithm.portfolio, algorithm.settings.minimumOrderMarginPortfolioPercentage)))) {
          ticket = algorithm.marketOrder(security.symbol, quantity, true, target.tag);
          py.setItem(this._orderTickets, ticket.orderId, ticket);
        }
      }
      this._targetsCollection.clearFulfilled(algorithm);
    }
  }

  onOrderEvent(algorithm: QCAlgorithm, orderEvent: OrderEvent) {
    let ticket: any;
    algorithm.log(`${py.str(algorithm.time)} - Order event received: ${orderEvent}`);
    // This method will get events for all orders, but if we save the tickets in Execute we can filter
    // to process events for orders placed by this model
    if (py.contains(this._orderTickets, orderEvent.orderId)) {
      ticket = py.getItem(this._orderTickets, orderEvent.orderId);
      if (py.truthy(OrderExtensions.isFill(orderEvent.status))) {
        algorithm.debug(`Purchased Stock: ${orderEvent.symbol}`);
      }
      if (py.truthy(OrderExtensions.isClosed(orderEvent.status))) {
        py.delItem(this._orderTickets, orderEvent.orderId);
      }
    }
    this.orderEvents.push(orderEvent);
  }
}
