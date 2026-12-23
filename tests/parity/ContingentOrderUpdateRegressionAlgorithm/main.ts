// Port of Algorithm.Python/ContingentOrderUpdateRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ContingentOrderUpdateRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ContingentOrderUpdateRegressionAlgorithm extends QCAlgorithm {
  declare _entry: any;
  declare _step: any;
  declare _stopLoss: any;
  declare _symbol: any;
  declare _takeProfit: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._step = 0;
  }

  onData(slice: Slice) {
    let tickets: any;
    let updateFields: any;
    let entryFillTime: any;
    let takeProfitFillTime: any;
    const price = py.getItem(this.securities, this._symbol).price;
    if (this._step === 0) {
      tickets = this.bracketOrder(this._symbol, 100, py.round((price * 1.1), 2), py.round((price * 0.8), 2), py.round((price * 0.9), 2));
      [this._entry, this._takeProfit, this._stopLoss] = tickets;
    } else if (this._step === 1) {
      this._assertSuccess(this._takeProfit.updateLimitPrice(py.round((price * 0.95), 2), "Updated take profit"));
      updateFields = new UpdateOrderFields();
      updateFields.stopPrice = py.round((price * 0.85), 2);
      updateFields.quantity = -100;
      updateFields.tag = "Updated stop loss";
      this._assertSuccess(this._stopLoss.update(updateFields));
    } else if ((this._step === 2 || this._step === 3)) {
      if ((this._takeProfit.status !== OrderStatus.UpdateSubmitted || !this._takeProfit.contingency.isWaitingForTrigger || this._takeProfit.quantityFilled !== 0 || this._takeProfit.tag !== "Updated take profit" || py.get(this._takeProfit, OrderField.LimitPrice) >= price || this._stopLoss.status !== OrderStatus.UpdateSubmitted || !this._stopLoss.contingency.isWaitingForTrigger || this._stopLoss.tag !== "Updated stop loss")) {
        throw new RegressionTestException(`Expected the held orders to be updated but not filled: ${this._takeProfit} | ${this._stopLoss}`);
      }
      if (this._step === 3) {
        this._assertSuccess(this._entry.updateLimitPrice(py.round((price * 1.01), 2), "Updated entry"));
      }
    } else if (this._step === 4) {
      if ((this._takeProfit.status !== OrderStatus.Filled || this._stopLoss.status !== OrderStatus.Canceled || this.portfolio.invested)) {
        throw new RegressionTestException(`Expected the take profit to be filled and the stop loss canceled: ${this._takeProfit} | ${this._stopLoss}`);
      }
      entryFillTime = py.next(py.gen(this._entry.orderEvents, (x: any) => x, (x: any) => (x.status === OrderStatus.Filled))).utcTime;
      takeProfitFillTime = py.next(py.gen(this._takeProfit.orderEvents, (x: any) => x, (x: any) => (x.status === OrderStatus.Filled))).utcTime;
      if (!py.eq(takeProfitFillTime, py.add(entryFillTime, py.timedelta({ minutes: 1 })))) {
        throw new RegressionTestException(`Expected the take profit to fill the minute after the entry, entry: ${entryFillTime} take profit: ${takeProfitFillTime}`);
      }
      // closed orders can't be updated
      if (this._stopLoss.updateStopPrice(1).isSuccess) {
        throw new RegressionTestException("Expected the update of a canceled order to fail");
      }
    }
    this._step += 1;
  }

  _assertSuccess(response: OrderResponse) {
    if (!response.isSuccess) {
      throw new RegressionTestException(`Expected the order request to succeed: ${response}`);
    }
  }

  onEndOfAlgorithm() {
    if (this._step < 5) {
      throw new RegressionTestException(`Unexpected step count ${this._step}`);
    }
  }
}
