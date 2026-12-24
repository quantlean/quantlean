// Port of Algorithm.Python/FutureOptionDailyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionDailyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionDailyRegressionAlgorithm extends QCAlgorithm {
  declare es: any;
  declare esOption: any;

  initialize() {
    this.setStartDate(2020, 1, 6);
    this.setEndDate(2020, 1, 8);
    const resolution = Resolution.Daily;
    // Add our underlying future contract
    this.es = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)), resolution).symbol;
    // Attempt to fetch a specific ITM future option contract
    const esOptions = py.list(this.optionChain(this.es)).filter((x: any) => (x.id.strikePrice === 3200 && x.id.optionRight === OptionRight.Call)).map((x: any) => this.addFutureOptionContract(x, resolution).symbol);
    this.esOption = esOptions[0];
    // Validate it is the expected contract
    const expectedContract = QCSymbol.createOption(this.es, Market.CME, OptionStyle.American, OptionRight.Call, 3200, py.datetime(2020, 3, 20));
    if (!py.eq(this.esOption, expectedContract)) {
      throw Object.assign(new Error(`Contract ${this.esOption} was not the expected contract ${expectedContract}`), { name: "AssertionError" });
    }
    // On daily resolution the order fills at the daily close, so buy on the first day with available data and
    // liquidate the next day, once the purchase has filled at the previous close
    this.schedule.on(this.dateRules.on(2020, 1, 7), this.timeRules.at(10, 0, 0), this.scheduleCallbackBuy.bind(this));
    this.schedule.on(this.dateRules.on(2020, 1, 8), this.timeRules.at(14, 0, 0), this.scheduleCallbackLiquidate.bind(this));
  }

  scheduleCallbackBuy() {
    this.marketOrder(this.esOption, 1);
  }

  onData(slice: Slice) {
    if (py.hour(slice.time) !== 17) {
      throw Object.assign(new Error(`Expected data at 5PM each day; instead was ${py.str(slice.time)}`), { name: "AssertionError" });
    }
  }

  scheduleCallbackLiquidate() {
    this.liquidate();
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
  }
}
