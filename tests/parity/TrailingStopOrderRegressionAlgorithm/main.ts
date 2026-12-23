// Port of Algorithm.Python/TrailingStopOrderRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TrailingStopOrderRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

/** Basic algorithm demonstrating how to place trailing stop orders. */
export class TrailingStopOrderRegressionAlgorithm extends QCAlgorithm {
  buyTrailingAmount: any = 2;
  sellTrailingAmount: any = 0.5;
  asynchronousOrders: any = false;
  declare _buyOrderTicket: any;
  declare _previousSlice: any;
  declare _sellOrderTicket: any;
  declare _symbol: any;

  initialize() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 11);
    this.setCash(100000);
    this._symbol = this.addEquity("SPY").symbol;
    this._buyOrderTicket = null;
    this._sellOrderTicket = null;
    this._previousSlice = null;
  }

  onData(slice: Slice) {
    let stopPrice: any;
    let low: any;
    let stopPriceToMarketPriceDistance: any;
    let high: any;
    if (!py.truthy(slice.containsKey(this._symbol))) {
      return;
    }
    if (this._buyOrderTicket == null) {
      this._buyOrderTicket = this.trailingStopOrder(this._symbol, 100, this.buyTrailingAmount, false, this.asynchronousOrders);
    } else if (this._buyOrderTicket.status !== OrderStatus.Filled) {
      stopPrice = py.get(this._buyOrderTicket, OrderField.StopPrice);
      // Get the previous bar to compare to the stop price,
      // because stop price update attempt with the current slice data happens after OnData.
      low = (py.truthy(this._previousSlice.quoteBars.containsKey(this._symbol)) ? py.getItem(this._previousSlice.quoteBars, this._symbol).ask.low : py.getItem(this._previousSlice.bars, this._symbol).low);
      stopPriceToMarketPriceDistance = (stopPrice - low);
      if (stopPriceToMarketPriceDistance > this.buyTrailingAmount) {
        throw Object.assign(new Error(`StopPrice ${stopPrice} should be within ${this.buyTrailingAmount} of the previous low price ${low} at all times.`), { name: "AssertionError" });
      }
    }
    if (this._sellOrderTicket == null) {
      if (this.portfolio.invested) {
        this._sellOrderTicket = this.trailingStopOrder(this._symbol, -100, this.sellTrailingAmount, false, this.asynchronousOrders);
      }
    } else if (this._sellOrderTicket.status !== OrderStatus.Filled) {
      stopPrice = py.get(this._sellOrderTicket, OrderField.StopPrice);
      // Get the previous bar to compare to the stop price,
      // because stop price update attempt with the current slice data happens after OnData.
      high = (py.truthy(this._previousSlice.quoteBars.containsKey(this._symbol)) ? py.getItem(this._previousSlice.quoteBars, this._symbol).bid.high : py.getItem(this._previousSlice.bars, this._symbol).high);
      stopPriceToMarketPriceDistance = (high - stopPrice);
      if (stopPriceToMarketPriceDistance > this.sellTrailingAmount) {
        throw Object.assign(new Error(`StopPrice ${stopPrice} should be within ${this.sellTrailingAmount} of the previous high price ${high} at all times.`), { name: "AssertionError" });
      }
    }
    this._previousSlice = slice;
  }

  onOrderEvent(orderEvent: OrderEvent) {
    let stopPrice: any;
    if (orderEvent.status === OrderStatus.Filled) {
      if (orderEvent.direction === OrderDirection.Buy) {
        stopPrice = py.get(this._buyOrderTicket, OrderField.StopPrice);
        if (orderEvent.fillPrice < stopPrice) {
          throw Object.assign(new Error(`Buy trailing stop order should have filled with price greater than or equal to the stop price ${stopPrice}. Fill price: ${orderEvent.fillPrice}`), { name: "AssertionError" });
        }
      } else {
        stopPrice = py.get(this._sellOrderTicket, OrderField.StopPrice);
        if (orderEvent.fillPrice > stopPrice) {
          throw Object.assign(new Error(`Sell trailing stop order should have filled with price less than or equal to the stop price ${stopPrice}. Fill price: ${orderEvent.fillPrice}`), { name: "AssertionError" });
        }
      }
    }
  }

  onEndOfAlgorithm() {
    for (const ticket of this.transactions.getOrderTickets()) {
      if (!py.eq(ticket.submitRequest.asynchronous, this.asynchronousOrders)) {
        throw Object.assign(new Error("Expected all orders to have the same asynchronous flag as the algorithm."), { name: "AssertionError" });
      }
    }
  }
}
