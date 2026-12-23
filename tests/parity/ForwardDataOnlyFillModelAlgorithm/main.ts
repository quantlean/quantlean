// Port of Algorithm.Python/ForwardDataOnlyFillModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ForwardDataOnlyFillModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class ForwardDataOnlyFillModelAlgorithm extends QCAlgorithm {
  declare security: any;

  initialize() {
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 10, 31);
    this.security = this.addEquity("SPY", Resolution.Hour);
    this.security.setFillModel(new ForwardDataOnlyFillModel());
    this.schedule.on(this.dateRules.weekStart(), this.timeRules.afterMarketOpen(this.security.symbol), this.trade.bind(this));
  }

  trade() {
    let ticket: any;
    if (!this.portfolio.invested) {
      if ((py.hour(this.time) !== 9 || py.minute(this.time) !== 30)) {
        throw Object.assign(new Error(`Unexpected event time ${py.str(this.time)}`), { name: "AssertionError" });
      }
      ticket = this.buy("SPY", 1);
      if (ticket.status !== OrderStatus.Submitted) {
        throw Object.assign(new Error(`Unexpected order status ${ticket.status}`), { name: "AssertionError" });
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    this.debug(`OnOrderEvent:: ${orderEvent}`);
    if ((orderEvent.status === OrderStatus.Filled && (py.hour(this.time) !== 10 || py.minute(this.time) !== 0))) {
      throw Object.assign(new Error(`Unexpected fill time ${py.str(this.time)}`), { name: "AssertionError" });
    }
  }
}

export class ForwardDataOnlyFillModel extends EquityFillModel {
  fill(parameters: FillModelParameters) {
    let data: any;
    const orderLocalTime = Extensions.convertFromUtc(parameters.order.time, parameters.security.exchange.timeZone);
    for (const dataType of [QuoteBar, TradeBar, Tick] as any[]) {
      data = parameters.security.cache.getData(dataType);
      if ((!(data == null) && orderLocalTime <= data.endTime)) {
        return super.fill(parameters);
      }
    }
    return new Fill([]);
  }
}
