// Port of Algorithm.Python/CanLiquidateWithOrderPropertiesRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CanLiquidateWithOrderPropertiesRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CanLiquidateWithOrderPropertiesRegressionAlgorithm extends QCAlgorithm {
  declare closeExchange: any;
  declare openExchange: any;

  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 6);
    this.setCash(100000);
    this.openExchange = py.datetime(2014, 6, 6, 10, 0, 0);
    this.closeExchange = py.datetime(2014, 6, 6, 16, 0, 0);
    this.addEquity("AAPL", Resolution.Minute);
  }

  onData(slice: Slice) {
    let orderProperties: any;
    let tickets: any;
    if ((this.time > this.openExchange && this.time < this.closeExchange)) {
      if (!this.portfolio.invested) {
        this.marketOrder("AAPL", 10);
      } else {
        orderProperties = new OrderProperties();
        orderProperties.timeInForce = TimeInForce.Day;
        tickets = this.liquidate(undefined, true, undefined, orderProperties);
        for (const ticket of py.iter(tickets)) {
          if (!py.eq(ticket.submitRequest.orderProperties.timeInForce, TimeInForce.Day)) {
            throw Object.assign(new Error(`The TimeInForce for all orders should be daily, but it was ${ticket.submitRequest.orderProperties.timeInForce}`), { name: "AssertionError" });
          }
        }
      }
    }
  }
}
