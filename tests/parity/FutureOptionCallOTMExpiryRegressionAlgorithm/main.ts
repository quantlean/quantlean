// Port of Algorithm.Python/FutureOptionCallOTMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionCallOTMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionCallOTMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare es19m20: any;
  declare esOption: any;
  declare expectedContract: any;

  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 6, 30);
    this.es19m20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 6, 19)), Resolution.Minute).symbol;
    // Select a future option expiring ITM, and add it to the algorithm.
    this.esOption = this.addFutureOptionContract(py.list(py.sorted(py.list(this.optionChain(this.es19m20)).filter((x: any) => (x.id.strikePrice >= 3300.0 && x.id.optionRight === OptionRight.Call)).map((x: any) => x), (x: any) => x.id.strikePrice))[0], Resolution.Minute).symbol;
    this.expectedContract = QCSymbol.createOption(this.es19m20, Market.CME, OptionStyle.American, OptionRight.Call, 3300.0, py.datetime(2020, 6, 19));
    if (!py.eq(this.esOption, this.expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedContract} was not found in the chain`), { name: "AssertionError" });
    }
    // Place order after regular market opens
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.es19m20, 1), this.scheduledMarketOrder.bind(this));
  }

  scheduledMarketOrder() {
    this.marketOrder(this.esOption, 1);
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
      throw Object.assign(new Error("Invalid state: did not expect a position for the underlying to be opened, since this contract expires OTM"), { name: "AssertionError" });
    }
    // Expected contract is ES19M20 Call Option expiring OTM @ 3300
    if (py.eq(security.symbol, this.expectedContract)) {
      this.assertFutureOptionContractOrder(orderEvent, security);
    } else {
      throw Object.assign(new Error(`Received order event for unknown Symbol: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
    this.log(`${orderEvent}`);
  }

  assertFutureOptionContractOrder(orderEvent: OrderEvent, option: Security) {
    if ((orderEvent.direction === OrderDirection.Buy && option.holdings.quantity !== 1)) {
      throw Object.assign(new Error(`No holdings were created for option contract ${option.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error("Holdings were found after a filled option exercise"), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && !py.contains(orderEvent.message, "OTM"))) {
      throw Object.assign(new Error("Contract did not expire OTM"), { name: "AssertionError" });
    }
    if (py.contains(orderEvent.message, "Exercise")) {
      throw Object.assign(new Error("Exercised option, even though it expires OTM"), { name: "AssertionError" });
    }
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
  }
}
