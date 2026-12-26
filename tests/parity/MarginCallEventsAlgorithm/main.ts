// Port of Algorithm.Python/MarginCallEventsAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MarginCallEventsAlgorithm.cs. py2ts: manual
import * as py from '../_prelude/py';

/**
 * This algorithm showcases two margin related event handlers.
 * on_margin_call_warning: Fired when a portfolio's remaining margin dips below 5% of the total portfolio value
 * on_margin_call: Fired immediately before margin call orders are executed, this gives the algorithm a chance to regain margin on its own through liquidation
 */
export class MarginCallEventsAlgorithm extends QCAlgorithm {
  initialize() {
    this.setCash(100000);
    this.setStartDate(2013, 10, 1);
    this.setEndDate(2013, 12, 11);
    this.addEquity("SPY", Resolution.Second);
    // cranking up the leverage increases the odds of a margin call
    // when the security falls in value
    py.getItem(this.securities, "SPY").setLeverage(100);
  }

  onData(data: Slice) {
    if (!this.portfolio.invested) {
      this.setHoldings("SPY", 100);
    }
  }

  onMarginCall(requests: Lean.ManagedList<SubmitOrderRequest>) {
    let newQuantity: any;
    for (const order of requests.toArray()) { // a snapshot: the list is modified in the loop (requests.ToList() in the C# version)
      newQuantity = py.int((order.quantity * 1.1));
      py.remove(requests, order);
      requests.add(new SubmitOrderRequest(order.orderType, order.securityType, order.symbol, newQuantity, order.stopPrice, order.limitPrice, this.time, "on_margin_call"));
    }
    return requests;
  }

  onMarginCallWarning() {
    const spyHoldings = py.getItem(this.securities, "SPY").holdings.quantity;
    const shares = py.int((-spyHoldings * 0.005));
    this.error(py.format("{0} - on_margin_call_warning(): Liquidating {1} shares of SPY to avoid margin call.", this.time, shares));
    this.marketOrder("SPY", shares);
  }
}
