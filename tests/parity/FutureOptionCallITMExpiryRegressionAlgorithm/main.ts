// Port of Algorithm.Python/FutureOptionCallITMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionCallITMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionCallITMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare es19m20: any;
  declare esOption: any;
  declare expectedContract: any;

  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 6, 30);
    this.es19m20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 6, 19)), Resolution.Minute).symbol;
    // Select a future option expiring ITM, and add it to the algorithm.
    this.esOption = this.addFutureOptionContract(py.list(py.sorted(py.list(this.optionChain(this.es19m20)).filter((x: any) => (x.id.strikePrice <= 3200.0 && x.id.optionRight === OptionRight.Call)).map((x: any) => x), (x: any) => x.id.strikePrice, true))[0], Resolution.Minute).symbol;
    this.expectedContract = QCSymbol.createOption(this.es19m20, Market.CME, OptionStyle.American, OptionRight.Call, 3200.0, py.datetime(2020, 6, 19));
    if (!py.eq(this.esOption, this.expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedContract} was not found in the chain`), { name: "AssertionError" });
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.es19m20, 1), this.scheduleCallback.bind(this));
  }

  scheduleCallback() {
    this.marketOrder(this.esOption, 1);
  }

  onData(data: Slice) {
    for (const delisting of py.values(data.delistings)) {
      if (delisting.type === DelistingType.Warning) {
        if (!py.eq(delisting.time, py.datetime(2020, 6, 19))) {
          throw Object.assign(new Error(`Delisting warning issued at unexpected date: ${py.str(delisting.time)}`), { name: "AssertionError" });
        }
      } else if (delisting.type === DelistingType.Delisted) {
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
    this.log(`${py.str(this.time)} -- ${orderEvent.symbol} :: Price: ${py.getItem(this.securities, orderEvent.symbol).holdings.price} Qty: ${py.getItem(this.securities, orderEvent.symbol).holdings.quantity} Direction: ${orderEvent.direction} Msg: ${orderEvent.message}`);
  }

  assertFutureOptionOrderExercise(orderEvent: OrderEvent, future: Security, optionContract: Security) {
    const expectedLiquidationTimeUtc = py.datetime(2020, 6, 20, 4, 0, 0);
    if ((orderEvent.direction === OrderDirection.Sell && future.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Did not liquidate existing holdings for Symbol ${future.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && !py.eq(orderEvent.utcTime, expectedLiquidationTimeUtc))) {
      throw Object.assign(new Error(`Liquidated future contract, but not at the expected time. Expected: ${expectedLiquidationTimeUtc} - found ${orderEvent.utcTime}`), { name: "AssertionError" });
    }
    // No way to detect option exercise orders or any other kind of special orders
    // other than matching strings, for now.
    if (py.contains(orderEvent.message, "Option Exercise")) {
      if (orderEvent.fillPrice !== 3200.0) {
        throw Object.assign(new Error("Option did not exercise at expected strike price (3200)"), { name: "AssertionError" });
      }
      if (future.holdings.quantity !== 1) {
        throw Object.assign(new Error(`Exercised option contract, but we have no holdings for Future ${future.symbol}`), { name: "AssertionError" });
      }
      if (optionContract.holdings.quantity !== 0) {
        throw Object.assign(new Error(`Exercised option contract, but we have holdings for Option contract ${optionContract.symbol}`), { name: "AssertionError" });
      }
    }
  }

  assertFutureOptionContractOrder(orderEvent: OrderEvent, option: Security) {
    if ((orderEvent.direction === OrderDirection.Buy && option.holdings.quantity !== 1)) {
      throw Object.assign(new Error(`No holdings were created for option contract ${option.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Holdings were found after a filled option exercise`), { name: "AssertionError" });
    }
    if ((py.contains(orderEvent.message, "Exercise") && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Holdings were found after exercising option contract ${option.symbol}`), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
  }
}
