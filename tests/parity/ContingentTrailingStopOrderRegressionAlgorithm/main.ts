// Port of Algorithm.Python/ContingentTrailingStopOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ContingentTrailingStopOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ContingentTrailingStopOrderRegressionAlgorithm extends QCAlgorithm {
  _trailingPercentage: any = 0.005;
  declare _assertedTriggeredStopPrice: any;
  declare _entry: any;
  declare _symbol: any;
  declare _trailingStop: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._entry = null;
    this._trailingStop = null;
    this._assertedTriggeredStopPrice = false;
  }

  onData(slice: Slice) {
    let expectedStopPrice: any;
    const price = py.getItem(this.securities, this._symbol).price;
    if (this._entry == null) {
      this._trailingStop = this.orderFactory.trailingStopOrder(this._symbol, -100, this._trailingPercentage, true, undefined, "Trailing stop");
      this._entry = this.orderFactory.limitOrder(this._symbol, 100, py.round((price * 0.999), 2), undefined, "Entry").triggers(this._trailingStop);
      this.order(this._entry);
    }
    const stopPrice = py.get(this._ticket(this._trailingStop), OrderField.StopPrice);
    if (this._ticket(this._trailingStop).contingency.isWaitingForTrigger) {
      if (stopPrice !== 0) {
        throw new RegressionTestException(`Expected the stop price of the held trailing stop order not to be set yet but was ${stopPrice}`);
      }
    } else if (!this._assertedTriggeredStopPrice) {
      this._assertedTriggeredStopPrice = true;
      // it was just triggered, the stop price is set from the current market price
      expectedStopPrice = (price * (1 - this._trailingPercentage));
      if ((this._ticket(this._entry).status !== OrderStatus.Filled || py.abs((stopPrice - expectedStopPrice)) > 0.01)) {
        throw new RegressionTestException(`Expected the stop price to be ${expectedStopPrice} but was ${stopPrice}`);
      }
    }
  }

  _ticket(request: SubmitOrderRequest) {
    return this.transactions.getOrderTicket(request.orderId);
  }

  onEndOfAlgorithm() {
    if ((!this._assertedTriggeredStopPrice || this._ticket(this._trailingStop).status !== OrderStatus.Filled || this.portfolio.invested)) {
      throw new RegressionTestException(`Expected the trailing stop order to be triggered and filled: ${this._ticket(this._trailingStop)}`);
    }
    // it trailed the market price up before filling
    const entryFillPrice = this._ticket(this._entry).averageFillPrice;
    if (py.get(this._ticket(this._trailingStop), OrderField.StopPrice) <= (entryFillPrice * (1 - this._trailingPercentage))) {
      throw new RegressionTestException("Expected the stop price to trail the market price");
    }
  }
}
