// Port of Algorithm.Python/IndexOptionPutOTMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionPutOTMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionCallOTMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare expectedContract: any;
  declare spx: any;
  declare spxOption: any;
  declare spxOptionContract: any;
  declare spxOptions: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 31);
    this.spx = this.addIndex("SPX", Resolution.Minute).symbol;
    // Select an index option call expiring OTM, and add it to the algorithm.
    this.spxOptions = py.list(this.optionChain(this.spx));
    this.spxOptions = py.list(this.spxOptions).filter((i: any) => (i.id.strikePrice <= 3200 && i.id.optionRight === OptionRight.Put && py.year(i.id.date) === 2021 && py.month(i.id.date) === 1)).map((i: any) => i);
    this.spxOptionContract = py.list(py.sorted(this.spxOptions, (x: any) => x.id.strikePrice, true))[0];
    this.spxOption = this.addIndexOptionContract(this.spxOptionContract, Resolution.Minute).symbol;
    this.expectedContract = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Put, 3200, py.datetime(2021, 1, 15));
    if (!py.eq(this.spxOption, this.expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedContract} was not found in the chain`), { name: "AssertionError" });
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.spx, 1), () => this.marketOrder(this.spxOption, 1));
  }

  onData(data: Slice) {
    for (const delisting of py.values(data.delistings)) {
      if (delisting.type === DelistingType.Warning) {
        if (!py.eq(delisting.time, py.datetime(2021, 1, 15))) {
          throw Object.assign(new Error(`Delisting warning issued at unexpected date: ${py.str(delisting.time)}`), { name: "AssertionError" });
        }
      }
      if (delisting.type === DelistingType.Delisted) {
        if (!py.eq(delisting.time, py.datetime(2021, 1, 16))) {
          throw Object.assign(new Error(`Delisting happened at unexpected date: ${py.str(delisting.time)}`), { name: "AssertionError" });
        }
      }
    }
  }

  onOrderEvent(orderEvent: OrderEvent) {
    if (orderEvent.status !== OrderStatus.Filled) {
      return;
    }
    if (!py.contains(this.securities, orderEvent.symbol)) {
      throw Object.assign(new Error(`Order event Symbol not found in Securities collection: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
    const security = py.getItem(this.securities, orderEvent.symbol);
    if (py.eq(security.symbol, this.spx)) {
      throw Object.assign(new Error("Invalid state: did not expect a position for the underlying to be opened, since this contract expires OTM"), { name: "AssertionError" });
    }
    if (py.eq(security.symbol, this.expectedContract)) {
      this.assertIndexOptionContractOrder(orderEvent, security);
    } else {
      throw Object.assign(new Error(`Received order event for unknown Symbol: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
  }

  assertIndexOptionContractOrder(orderEvent: OrderEvent, option: Security) {
    if ((orderEvent.direction === OrderDirection.Buy && option.holdings.quantity !== 1)) {
      throw Object.assign(new Error(`No holdings were created for option contract ${option.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error("Holdings were found after a filled option exercise"), { name: "AssertionError" });
    }
    if ((orderEvent.direction === OrderDirection.Sell && !(py.contains(orderEvent.message, "OTM")))) {
      throw Object.assign(new Error("Contract did not expire OTM"), { name: "AssertionError" });
    }
    if (py.contains(orderEvent.message, "Exercise")) {
      throw Object.assign(new Error("Exercised option, even though it expires OTM"), { name: "AssertionError" });
    }
  }

  // <summary>
  // Run at the end of the algorithm to ensure the algorithm has no holdings
  // </summary>
  // <exception cref="Exception">The algorithm has holdings</exception>
  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.keys(this.portfolio)).join(", ")}`), { name: "AssertionError" });
    }
  }
}
