// Port of Algorithm.Python/IndexOptionShortPutITMExpiryRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionShortPutITMExpiryRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class IndexOptionShortCallITMExpiryRegressionAlgorithm extends QCAlgorithm {
  declare expectedContract: any;
  declare spx: any;
  declare spxOption: any;
  declare spxOptionContract: any;
  declare spxOptions: any;

  initialize() {
    this.setStartDate(2021, 1, 4);
    this.setEndDate(2021, 1, 31);
    this.setCash(1000000);
    this.portfolio.setMarginCallModel(MarginCallModel.Null);
    // avoid getting assigned
    this.setSecurityInitializer(new CompositeSecurityInitializer(this.securityInitializer, new FuncSecurityInitializer(this.customSecurityInitializer.bind(this))));
    this.spx = this.addIndex("SPX", Resolution.Minute).symbol;
    // Select an index option expiring ITM, and add it to the algorithm.
    this.spxOptions = py.list(this.optionChain(this.spx));
    this.spxOptions = py.list(this.spxOptions).filter((i: any) => (i.id.strikePrice <= 4200 && i.id.optionRight === OptionRight.Put && py.year(i.id.date) === 2021 && py.month(i.id.date) === 1)).map((i: any) => i);
    this.spxOptionContract = py.list(py.sorted(this.spxOptions, (x: any) => x.id.strikePrice, true))[0];
    this.spxOption = this.addIndexOptionContract(this.spxOptionContract, Resolution.Minute).symbol;
    this.expectedContract = QCSymbol.createOption(this.spx, Market.USA, OptionStyle.European, OptionRight.Put, 4200, py.datetime(2021, 1, 15));
    if (!py.eq(this.spxOption, this.expectedContract)) {
      throw Object.assign(new Error(`Contract self.expected_contract was not found in the chain`), { name: "AssertionError" });
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.spx, 1), () => this.marketOrder(this.spxOption, -1));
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
      this.assertIndexOptionOrderExercise(orderEvent, security, py.getItem(this.securities, this.expectedContract));
    } else if (py.eq(security.symbol, this.expectedContract)) {
      this.assertIndexOptionContractOrder(orderEvent, security);
    } else {
      throw Object.assign(new Error(`Received order event for unknown Symbol: ${orderEvent.symbol}`), { name: "AssertionError" });
    }
  }

  assertIndexOptionOrderExercise(orderEvent: OrderEvent, index: Security, optionContract: Security) {
    if (py.contains(orderEvent.message, "Assignment")) {
      if (orderEvent.fillPrice !== 4200) {
        throw Object.assign(new Error("Option was not assigned at expected strike price (4200)"), { name: "AssertionError" });
      }
      if ((orderEvent.direction !== OrderDirection.Sell || index.holdings.quantity !== 0)) {
        throw Object.assign(new Error(`Expected Qty: 0 index holdings for assigned index option ${index.symbol}, found ${index.holdings.quantity}`), { name: "AssertionError" });
      }
    } else if (index.holdings.quantity !== 0) {
      throw Object.assign(new Error(`Expected no holdings in index: ${index.symbol}`), { name: "AssertionError" });
    }
  }

  assertIndexOptionContractOrder(orderEvent: OrderEvent, option: Security) {
    if ((orderEvent.direction === OrderDirection.Sell && !py.eq(option.holdings.quantity, -1))) {
      throw Object.assign(new Error(`No holdings were created for option contract ${option.symbol}`), { name: "AssertionError" });
    }
    if ((orderEvent.isAssignment && option.holdings.quantity !== 0)) {
      throw Object.assign(new Error(`Holdings were found after option contract was assigned: ${option.symbol}`), { name: "AssertionError" });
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

  customSecurityInitializer(security: any) {
    if (py.truthy(Extensions.isOption(security.symbol.securityType))) {
      security.setOptionAssignmentModel(new NullOptionAssignmentModel());
    }
  }
}
