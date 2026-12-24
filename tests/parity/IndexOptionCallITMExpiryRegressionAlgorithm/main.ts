// Port of Algorithm.Python/IndexOptionCallITMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionCallITMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionCallITMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare expectedOptionContract: any;
  declare spx: any;
  declare spxOption: any;
  declare spxOptionContract: any;
  declare spxOptions: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 31);
    this.setCash(100000);
    this.spx = this.addIndex("SPX", Resolution.Minute).symbol;
    // Select an index option expiring ITM, and add it to the algorithm.
    this.spxOptions = py.list(this.optionChain(this.spx));
    this.spxOptions = py.list(this.spxOptions).filter((i: any) => (i.id.strikePrice <= 3200 && i.id.optionRight === OptionRight.Call && py.year(i.id.date) === 2021 && py.month(i.id.date) === 1)).map((i: any) => i);
    this.spxOptionContract = py.list(py.sorted(this.spxOptions, (x: any) => x.id.strikePrice, true))[0];
    this.spxOption = this.addIndexOptionContract(this.spxOptionContract, Resolution.Minute).symbol;
    this.expectedOptionContract = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Call, 3200, py.datetime(2021, 1, 15));
    if (!py.eq(this.spxOption, this.expectedOptionContract)) {
      throw Object.assign(new Error(`Contract ${this.expectedOptionContract} was not found in the chain`), { name: "AssertionError" });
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
      this.assertIndexOptionOrderExercise(orderEvent, security, py.getItem(this.securities, this.expectedOptionContract));
    } else if (py.eq(security.symbol, this.expectedOptionContract)) {
      this.assertIndexOptionContractOrder(orderEvent, security);
    } else {
      throw Object.assign(new Error(`Received order event for unknown Symbol: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
    this.log(`${py.str(this.time)} -- ${orderEvent.symbol} :: Price: ${py.getItem(this.securities, orderEvent.symbol).holdings.price} Qty: ${py.getItem(this.securities, orderEvent.symbol).holdings.quantity} Direction: ${orderEvent.direction} Msg: ${orderEvent.message}`);
  }

  assertIndexOptionOrderExercise(orderEvent: OrderEvent, index: Security, optionContract: Security) {
    if (py.contains(orderEvent.message, "Option Exercise")) {
      if (orderEvent.fillPrice !== 3200) {
        throw Object.assign(new Error("Option did not exercise at expected strike price (3200)"), { name: "AssertionError" });
      }
      if (optionContract.holdings.quantity !== 0) {
        throw Object.assign(new Error(`Exercised option contract, but we have holdings for Option contract ${optionContract.symbol}`), { name: "AssertionError" });
      }
    }
  }

  assertIndexOptionContractOrder(orderEvent: OrderEvent, option: Security) {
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
