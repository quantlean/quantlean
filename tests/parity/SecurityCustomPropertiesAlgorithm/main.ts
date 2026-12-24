// Port of Algorithm.Python/SecurityCustomPropertiesAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/SecurityCustomPropertiesAlgorithm.cs.
import * as py from '../_prelude/py';

/**
 * Demonstration of how to use custom security properties.
 * In this algorithm we trade a security based on the values of slow and fast EMAs which are stored in the security itself.
 */
export class SecurityCustomPropertiesAlgorithm extends QCAlgorithm {
  declare spy: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this.spy = this.addEquity("SPY", Resolution.Minute);
    // Using the dynamic interface to store our indicator as a custom property.
    this.spy.slowEma = this.ema(this.spy.symbol, 30, Resolution.Minute);
    // Using the generic interface to store our indicator as a custom property.
    this.spy.add("fast_ema", this.ema(this.spy.symbol, 60, Resolution.Minute));
    // Using the indexer to store our indicator as a custom property
    py.setItem(this.spy, "bb", this.bb(this.spy.symbol, 20, 1, MovingAverageType.Simple, Resolution.Minute));
    // Fee factor to be used by the custom fee model
    this.spy.feeFactor = 2e-05;
    this.spy.setFeeModel(new CustomFeeModel());
    // This property will be used to store the prices used to calculate the fees in order to assert the correct fee factor is used.
    this.spy.ordersFeesPrices = new Map<any, any>();
  }

  onData(data: Slice) {
    let bb: any;
    if (!this.spy.fastEma.isReady) {
      return;
    }
    if (!this.portfolio.invested) {
      if (this.spy.slowEma > this.spy.fastEma) {
        this.setHoldings(this.spy.symbol, 1);
      }
    } else if (this.spy.get(ExponentialMovingAverage, "slow_ema") < this.spy.get(ExponentialMovingAverage, "fast_ema")) {
      this.liquidate(this.spy.symbol);
    }
    // Using the indexer to access our indicator
    bb = py.getItem(this.spy, "bb");
    this.plot("bb", bb.upperBand, bb.middleBand, bb.lowerBand);
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let fee: any;
    let expectedFee: any;
    if (orderEvent.status === OrderStatus.Filled) {
      fee = orderEvent.orderFee;
      expectedFee = ((py.getItem(this.spy.ordersFeesPrices, orderEvent.orderId) * orderEvent.absoluteFillQuantity) * this.spy.feeFactor);
      if (!(py.truthy(py.isclose(fee.value.amount, expectedFee)))) {
        throw Object.assign(new Error(`Custom fee model failed to set the correct fee. Expected: ${expectedFee}. Actual: ${fee.value.amount}`), { name: "AssertionError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if (this.transactions.ordersCount === 0) {
      throw Object.assign(new Error("No orders executed"), { name: "AssertionError" });
    }
  }
}

/** This custom fee is implemented for demonstration purposes only. */
export class CustomFeeModel extends FeeModel {
  getOrderFee(parameters: OrderFeeParameters) {
    let feeFactor: any;
    const security = parameters.security;
    // custom fee math using the fee factor stored in security instance
    feeFactor = security.feeFactor;
    if (feeFactor == null) {
      feeFactor = 1e-05;
    }
    // Store the price used to calculate the fee for this order
    py.setItem(py.getItem(security, "orders_fees_prices"), parameters.order.id, security.price);
    const fee = Math.max(1.0, ((security.price * parameters.order.absoluteQuantity) * feeFactor));
    return new OrderFee(new CashAmount(fee, "USD"));
  }
}
