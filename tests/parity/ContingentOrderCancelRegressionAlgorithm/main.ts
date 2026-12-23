// Port of Algorithm.Python/ContingentOrderCancelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ContingentOrderCancelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ContingentOrderCancelRegressionAlgorithm extends QCAlgorithm {
  declare _step: any;
  declare _symbol: any;
  declare _tickets: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY", Resolution.Minute).symbol;
    this._step = 0;
    this._tickets = null;
  }

  onData(slice: Slice) {
    let takeProfit: any;
    let stopLoss: any;
    let entry: any;
    let response: any;
    let parentId: any;
    let takeProfitId: any;
    const price = py.getItem(this.securities, this._symbol).price;
    // far from the market price, won't fill
    const entryPrice = py.round((price * 0.9), 2);
    if (this._step === 0) {
      takeProfit = this.orderFactory.limitOrder(this._symbol, -100, (price * 1.1)).triggers(this.orderFactory.marketOrder(this._symbol, 10));
      stopLoss = this.orderFactory.stopMarketOrder(this._symbol, -100, (price * 0.8));
      entry = this.orderFactory.limitOrder(this._symbol, 100, entryPrice).triggers(this.orderFactory.oneCancelsOther(takeProfit, stopLoss));
      this._tickets = this.order(entry);
      if ((py.len(this._tickets) !== 4 || py.any(py.gen(py.slice(this._tickets, 1), (x: any) => !x.contingency.isWaitingForTrigger)))) {
        throw new RegressionTestException("Unexpected order tickets");
      }
    } else if (this._step === 1) {
      response = py.getItem(this._tickets, 0).cancel("Canceling the parent");
      if (!response.isSuccess) {
        throw new RegressionTestException(`Expected the cancel request to succeed: ${response}`);
      }
    } else if (this._step === 2) {
      this._assertCanceled(this._tickets, this._tickets);
      // tickets are: entry, take profit, the order triggered by the take profit and the stop loss
      parentId = py.getItem(this._tickets, 0).orderId;
      takeProfitId = py.getItem(this._tickets, 1).orderId;
      if ((py.any(py.gen([py.getItem(this._tickets, 1), py.getItem(this._tickets, 3)], (x: any) => !py.contains(py.at(x.orderEvents, -1).message, `Contingent parent order ${parentId} was canceled`))) || !py.contains(py.at(py.getItem(this._tickets, 2).orderEvents, -1).message, `Contingent parent order ${takeProfitId} was canceled`))) {
        throw new RegressionTestException("Unexpected cancel event message");
      }
      this._tickets = this.order(this.orderFactory.limitOrder(this._symbol, 100, entryPrice).bracket((price * 1.1), (price * 0.8)));
    } else if (this._step === 3) {
      py.getItem(this._tickets, 1).cancel("Canceling the held take profit");
    } else if (this._step === 4) {
      this._assertCanceled(this._tickets, py.slice(this._tickets, 1));
      if (!py.contains(py.at(py.getItem(this._tickets, 2).orderEvents, -1).message, `Contingent sibling order ${py.getItem(this._tickets, 1).orderId} was canceled`)) {
        throw new RegressionTestException("Unexpected cancel event message for the sibling stop loss");
      }
      py.getItem(this._tickets, 0).cancel();
    } else if (this._step === 5) {
      this._assertCanceled(this._tickets, this._tickets);
      this.marketOrder(this._symbol, 100);
      this._tickets = this.oneCancelsOtherOrder([this.orderFactory.limitOrder(this._symbol, -100, py.round((price * 1.1), 2)), this.orderFactory.stopMarketOrder(this._symbol, -100, py.round((price * 0.9), 2))]);
    } else if (this._step === 6) {
      py.getItem(this._tickets, 0).cancel("Canceling a sibling");
    } else if (this._step === 7) {
      this._assertCanceled(this._tickets, this._tickets);
      // liquidate
      this.liquidate();
    } else if (this._step === 8) {
      this._assertCanceled(this._tickets, this._tickets);
      if ((this.portfolio.invested || py.len(this.transactions.getOpenOrders()) !== 0)) {
        throw new RegressionTestException("Expected no position nor open orders");
      }
    }
    this._step += 1;
  }

  _assertCanceled(tickets: any, expectedCanceled: any) {
    let expectedStatus: any;
    const canceled = py.list(expectedCanceled).map((x: any) => x.orderId);
    for (const ticket of py.iter(tickets)) {
      expectedStatus = (py.contains(canceled, ticket.orderId) ? OrderStatus.Canceled : OrderStatus.Submitted);
      if (!py.eq(ticket.status, expectedStatus)) {
        throw new RegressionTestException(`Expected order ${ticket.orderId} status to be ${expectedStatus} but was ${ticket.status}`);
      }
    }
  }

  onEndOfAlgorithm() {
    if (this._step < 9) {
      throw new RegressionTestException(`Unexpected step count ${this._step}`);
    }
  }
}
