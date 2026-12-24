// Port of Algorithm.Python/CustomPartialFillModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomPartialFillModelAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic template algorithm that implements a fill model with partial fills */
export class CustomPartialFillModelAlgorithm extends QCAlgorithm {
  declare holdings: any;
  declare spy: any;

  initialize() {
    this.setStartDate(2019, 1, 1);
    this.setEndDate(2019, 3, 1);
    const equity = this.addEquity("SPY", Resolution.Hour);
    this.spy = equity.symbol;
    this.holdings = equity.holdings;
    // Set the fill model
    equity.setFillModel(new CustomPartialFillModel(this));
  }

  onData(data: Slice) {
    const openOrders = this.transactions.getOpenOrders(this.spy);
    if (py.len(openOrders) !== 0) {
      return;
    }
    if ((py.day(this.time) > 10 && this.holdings.quantity <= 0)) {
      this.marketOrder(this.spy, 105, true);
    } else if ((py.day(this.time) > 20 && this.holdings.quantity >= 0)) {
      this.marketOrder(this.spy, -100, true);
    }
  }
}

/** Implements a custom fill model that inherits from FillModel. Override the MarketFill method to simulate partially filled orders */
export class CustomPartialFillModel extends FillModel {
  declare absoluteRemainingByOrderId: any;
  declare algorithm: any;

  constructor(algorithm: any) {
    super();
    this.algorithm = algorithm;
    this.absoluteRemainingByOrderId = new Map<any, any>();
  }

  marketFill(asset: any, order: any) {
    let price: any;
    const absoluteRemaining = py.get(this.absoluteRemainingByOrderId, order.id, order.absoluteQuantity);
    // Create the object
    const fill = super.marketFill(asset, order);
    // Set the fill amount
    fill.fillQuantity = (Math.sign(order.quantity) * 10);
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
    return fill;
  }
}
