// Port of Algorithm.Python/ComboOrdersFillModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ComboOrdersFillModelAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template algorithm that implements a fill model with combo orders */
export class ComboOrdersFillModelAlgorithm extends QCAlgorithm {
  declare _orderTypes: any;
  declare ibm: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2019, 1, 1);
    this.setEndDate(2019, 1, 20);
    this.spy = this.addEquity("SPY", Resolution.Hour);
    this.ibm = this.addEquity("IBM", Resolution.Hour);
    // Set the fill model
    this.spy.setFillModel(new CustomPartialFillModel());
    this.ibm.setFillModel(new CustomPartialFillModel());
    this._orderTypes = new Map<any, any>();
  }

  onData(data: Slice) {
    let legs: any;
    if (!this.portfolio.invested) {
      legs = [Leg.create(this.spy.symbol, 1), Leg.create(this.ibm.symbol, -1)];
      this.comboMarketOrder(legs, 100);
      this.comboLimitOrder(legs, 100, Math.round(this.spy.bidPrice));
      legs = [Leg.create(this.spy.symbol, 1, (Math.round(this.spy.bidPrice) + 1)), Leg.create(this.ibm.symbol, -1, (Math.round(this.ibm.bidPrice) + 1))];
      this.comboLegLimitOrder(legs, 100);
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let orderType: any;
    if (orderEvent.status === OrderStatus.Filled) {
      orderType = this.transactions.getOrderById(orderEvent.orderId).type;
      if ((orderType === OrderType.ComboMarket && orderEvent.absoluteFillQuantity !== 50)) {
        throw Object.assign(new Error(`The absolute quantity filled for all combo market orders should be 50, but for order ${orderEvent.orderId} was ${orderEvent.absoluteFillQuantity}`), { name: "AssertionError" });
      } else if ((orderType === OrderType.ComboLimit && orderEvent.absoluteFillQuantity !== 20)) {
        throw Object.assign(new Error(`The absolute quantity filled for all combo limit orders should be 20, but for order ${orderEvent.orderId} was ${orderEvent.absoluteFillQuantity}`), { name: "AssertionError" });
      } else if ((orderType === OrderType.ComboLegLimit && orderEvent.absoluteFillQuantity !== 10)) {
        throw Object.assign(new Error(`The absolute quantity filled for all combo leg limit orders should be 10, but for order ${orderEvent.orderId} was ${orderEvent.absoluteFillQuantity}`), { name: "AssertionError" });
      }
      py.setItem(this._orderTypes, orderType, 1);
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this._orderTypes) !== 3) {
      throw Object.assign(new Error(`Just 3 different types of order were submitted in this algorithm, but the amount of order types was ${py.len(this._orderTypes)}`), { name: "AssertionError" });
    }
    if (!py.contains(py.keys(this._orderTypes), OrderType.ComboMarket)) {
      throw Object.assign(new Error(`One Combo Market Order should have been submitted but it was not`), { name: "AssertionError" });
    }
    if (!py.contains(py.keys(this._orderTypes), OrderType.ComboLimit)) {
      throw Object.assign(new Error(`One Combo Limit Order should have been submitted but it was not`), { name: "AssertionError" });
    }
    if (!py.contains(py.keys(this._orderTypes), OrderType.ComboLegLimit)) {
      throw Object.assign(new Error(`One Combo Leg Limit Order should have been submitted but it was not`), { name: "AssertionError" });
    }
  }
}

/**
 * Implements a custom fill model that inherits from FillModel. Overrides combo_market_fill, combo_limit_fill and combo_leg_limit_fill
 * methods to test FillModelPythonWrapper works as expected
 */
export class CustomPartialFillModel extends FillModel {
  declare absoluteRemainingByOrderId: any;

  constructor() {
    super();
    this.absoluteRemainingByOrderId = new Map<any, any>();
  }

  fillOrdersPartially(parameters: FillModelParameters, fills: any, quantity: number) {
    let order: any;
    let absoluteRemaining: any;
    let price: any;
    const partialFills: any[] = [];
    if (py.len(fills) === 0) {
      return partialFills;
    }
    for (const [kvp, fill] of py.zip(py.sorted(parameters.securitiesForOrders, (x: any) => x.key.id), fills)) {
      order = kvp.key;
      absoluteRemaining = py.get(this.absoluteRemainingByOrderId, order.id, order.absoluteQuantity);
      // Set the fill amount
      fill.fillQuantity = (Math.sign(order.quantity) * quantity);
      if (py.eq(Math.min(py.abs(fill.fillQuantity), absoluteRemaining), absoluteRemaining)) {
        fill.fillQuantity = (Math.sign(order.quantity) * absoluteRemaining);
        fill.status = OrderStatus.Filled;
        py.pop(this.absoluteRemainingByOrderId, order.id, null);
      } else {
        fill.status = OrderStatus.PartiallyFilled;
        py.setItem(this.absoluteRemainingByOrderId, order.id, (absoluteRemaining - py.abs(fill.fillQuantity)));
        price = fill.fillPrice;
      }
      // self.algorithm.debug(f"{self.algorithm.time} - Partial Fill - Remaining {self.absolute_remaining_by_order_id[order.id]} Price - {price}")
      partialFills.push(fill);
    }
    return partialFills;
  }

  comboMarketFill(order: Order, parameters: FillModelParameters) {
    const fills = super.comboMarketFill(order, parameters);
    const partialFills = this.fillOrdersPartially(parameters, fills, 50);
    return partialFills;
  }

  comboLimitFill(order: Order, parameters: FillModelParameters) {
    const fills = super.comboLimitFill(order, parameters);
    const partialFills = this.fillOrdersPartially(parameters, fills, 20);
    return partialFills;
  }

  comboLegLimitFill(order: Order, parameters: FillModelParameters) {
    const fills = super.comboLegLimitFill(order, parameters);
    const partialFills = this.fillOrdersPartially(parameters, fills, 10);
    return partialFills;
  }
}
