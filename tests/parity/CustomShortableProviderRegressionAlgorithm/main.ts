// Port of Algorithm.Python/CustomShortableProviderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomShortableProviderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomShortableProviderRegressionAlgorithm extends QCAlgorithm {
  declare _orderId: any;
  declare _spy: any;

  initialize() {
    this.setCash(10000000);
    this.setStartDate(2013, 10, 4);
    this.setEndDate(2013, 10, 6);
    this._spy = this.addSecurity(SecurityType.Equity, "SPY", Resolution.Daily);
    this._spy.setShortableProvider(new CustomShortableProvider());
  }

  onData(data: Slice) {
    const spyShortableQuantity = this._spy.shortableProvider.shortableQuantity(this._spy.symbol, this.time);
    if ((spyShortableQuantity && spyShortableQuantity > 1000)) {
      this._orderId = this.sell("SPY", py.int(spyShortableQuantity)).orderId;
    }
  }

  onEndOfAlgorithm() {
    const transactions = this.transactions.ordersCount;
    if (transactions !== 1) {
      throw Object.assign(new Error(py.add("Algorithm should have just 1 order, but was ", py.str(transactions))), { name: "AssertionError" });
    }
    const orderQuantity = this.transactions.getOrderById(this._orderId).quantity;
    if (!py.eq(orderQuantity, -1001)) {
      throw Object.assign(new Error(`Quantity of order ${this._orderId} should be -1001 but was ${orderQuantity}`), { name: "AssertionError" });
    }
    const feeRate = this._spy.shortableProvider.feeRate(this._spy.symbol, this.time);
    if (feeRate !== 0.0025) {
      throw Object.assign(new Error(`Fee rate should be 0.0025, but was ${feeRate}`), { name: "AssertionError" });
    }
    const rebateRate = this._spy.shortableProvider.rebateRate(this._spy.symbol, this.time);
    if (rebateRate !== 0.0507) {
      throw Object.assign(new Error(`Rebate rate should be 0.0507, but was ${rebateRate}`), { name: "AssertionError" });
    }
  }
}

export class CustomShortableProvider extends NullShortableProvider {
  feeRate(symbol: QCSymbol, localTime: Date) {
    return 0.0025;
  }

  rebateRate(symbol: QCSymbol, localTime: Date) {
    return 0.0507;
  }

  shortableQuantity(symbol: QCSymbol, localTime: Date) {
    if (localTime < py.datetime(2013, 10, 4, 16, 0, 0)) {
      return 10;
    }
    return 1001;
  }
}
