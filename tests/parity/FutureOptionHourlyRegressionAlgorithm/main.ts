// Port of Algorithm.Python/FutureOptionHourlyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionHourlyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionHourlyRegressionAlgorithm extends QCAlgorithm {
  declare es: any;
  declare esOption: any;
  declare ticket: any;

  initialize() {
    this.setStartDate(2020, 1, 7);
    this.setEndDate(2020, 1, 8);
    const resolution = Resolution.Hour;
    // Add our underlying future contract
    this.es = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)), resolution).symbol;
    // Attempt to fetch a specific ITM future option contract
    const esOptions = py.list(this.optionChainProvider.getOptionContractList(this.es, this.time)).filter((x: any) => (x.id.strikePrice === 3200 && x.id.optionRight === OptionRight.Call)).map((x: any) => this.addFutureOptionContract(x, resolution).symbol);
    this.esOption = esOptions[0];
    // Validate it is the expected contract
    const expectedContract = QCSymbol.createOption(this.es, Market.CME, OptionStyle.American, OptionRight.Call, 3200, py.datetime(2020, 3, 20));
    if (!py.eq(this.esOption, expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.esOption} was not the expected contract ${expectedContract}`), { name: "AssertionError" });
    }
    // Schedule a purchase of this contract at noon
    this.schedule.on(this.dateRules.today, this.timeRules.noon, this.scheduleCallbackBuy.bind(this));
    // Schedule liquidation at 2pm when the market is open
    this.schedule.on(this.dateRules.today, this.timeRules.at(17, 0, 0), this.scheduleCallbackLiquidate.bind(this));
  }

  scheduleCallbackBuy() {
    this.ticket = this.marketOrder(this.esOption, 1);
  }

  onData(slice: Slice) {
    if (py.minute(slice.time) !== 0) {
      throw Object.assign(new Error(`Expected data only on hourly intervals; instead was ${py.str(slice.time)}`), { name: "AssertionError" });
    }
  }

  scheduleCallbackLiquidate() {
    this.liquidate();
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
    if (this.ticket.status !== OrderStatus.Filled) {
      throw Object.assign(new Error("Future option order failed to fill correctly"), { name: "AssertionError" });
    }
  }
}
