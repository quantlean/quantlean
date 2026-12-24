// Port of Algorithm.Python/FutureOptionShortCallITMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionShortCallITMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionShortCallITMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare es19m20: any;
  declare esOption: any;
  declare expectedContract: any;

  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 6, 30);
    this.es19m20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 6, 19)), Resolution.Minute).symbol;
    // Select a future option expiring ITM, and add it to the algorithm.
    this.esOption = this.addFutureOptionContract(py.list(py.sorted(py.list(this.optionChain(this.es19m20)).filter((x: any) => (x.id.strikePrice <= 3100.0 && x.id.optionRight === OptionRight.Call)).map((x: any) => x), (x: any) => x.id.strikePrice, true))[0], Resolution.Minute).symbol;
    this.expectedContract = QCSymbol.createOption(this.es19m20, Market.CME, OptionStyle.American, OptionRight.Call, 3100.0, py.datetime(2020, 6, 19));
    if (!py.eq(this.esOption, this.expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedContract} was not found in the chain`), { name: "AssertionError" });
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.es19m20, 1), this.scheduledMarketOrder.bind(this));
  }

  scheduledMarketOrder() {
    this.marketOrder(this.esOption, -1);
  }

  onData(data: Slice) {
    for (const delisting of py.values(data.delistings)) {
      if (delisting.type === DelistingType.Warning) {
        if (!py.eq(delisting.time, py.datetime(2020, 6, 19))) {
          throw Object.assign(new Error(`Delisting warning issued at unexpected date: ${py.str(delisting.time)}`), { name: "AssertionError" });
        }
      }
      if (delisting.type === DelistingType.Delisted) {
        if (!py.eq(delisting.time, py.datetime(2020, 6, 20))) {
          throw Object.assign(new Error(`Delisting happened at unexpected date: ${py.str(delisting.time)}`), { name: "AssertionError" });
        }
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status !== OrderStatus.Filled) {
      return;
    }
    if (!py.truthy(this.securities.containsKey(orderEvent.symbol))) {
      throw Object.assign(new Error(`Order event Symbol not found in Securities collection: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
    const security = py.getItem(this.securities, orderEvent.symbol);
    if (py.eq(security.symbol, this.es19m20)) {
      this.assertFutureOptionOrderExercise(orderEvent, security, py.getItem(this.securities, this.expectedContract));
    } else if (py.eq(security.symbol, this.expectedContract)) {
      this.assertFutureOptionContractOrder(orderEvent, security);
    } else {
      throw Object.assign(new Error(`Received order event for unknown Symbol: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
    this.log(`${orderEvent}`);
  }

  assertFutureOptionOrderExercise(orderEvent: OrderEvent, future: Security, optionContract: Security) {
    if (py.contains(orderEvent.message, "Assignment")) {
      if (orderEvent.fillPrice !== 3100.0) {
        throw Object.assign(new Error("Option was not assigned at expected strike price (3100)"), { name: "AssertionError" });
      }
      if ((orderEvent.direction !== OrderDirection.Sell || !py.eq(future.holdings.quantity, -1))) {
        throw Object.assign(new Error(`Expected Qty: -1 futures holdings for assigned future ${future.symbol}, found ${future.holdings.quantity}`), { name: "AssertionError" });
      }
      return;
    }
    if ((orderEvent.direction === OrderDirection.Buy && future.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Expected no holdings when liquidating future contract ${future.symbol}`), { name: "AssertionError" });
    }
  }

  assertFutureOptionContractOrder(orderEvent: OrderEvent, option: Security) {
    if ((orderEvent.direction === OrderDirection.Sell && !py.eq(option.holdings.quantity, -1))) {
      throw Object.assign(new Error(`No holdings were created for option contract ${option.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.isAssignment && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Holdings were found after option contract was assigned: ${option.symbol}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
  }
}
