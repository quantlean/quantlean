// Port of Algorithm.Python/FutureOptionBuySellCallIntradayRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionBuySellCallIntradayRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionBuySellCallIntradayRegressionAlgorithm extends QCAlgorithm {
  declare es19m20: any;
  declare es20h20: any;
  declare esOptions: any;
  declare expectedContracts: any;

  initialize() {
    this.setStartDate(2020, 1, 5);
    this.setEndDate(2020, 6, 30);
    this.es20h20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 3, 20)), Resolution.Minute).symbol;
    this.es19m20 = this.addFutureContract(QCSymbol.createFuture(Futures.Indices.SP500EMini, Market.CME, py.datetime(2020, 6, 19)), Resolution.Minute).symbol;
    // Select a future option expiring ITM, and add it to the algorithm.
    this.esOptions = py.list(py.add(py.list(this.optionChain(this.es19m20)), py.list(this.optionChain(this.es20h20)))).filter((i: any) => (i.id.strikePrice === 3200.0 && i.id.optionRight === OptionRight.Call)).map((i: any) => this.addFutureOptionContract(i, Resolution.Minute).symbol);
    this.expectedContracts = [QCSymbol.createOption(this.es20h20, Market.CME, OptionStyle.American, OptionRight.Call, 3200.0, py.datetime(2020, 3, 20)), QCSymbol.createOption(this.es19m20, Market.CME, OptionStyle.American, OptionRight.Call, 3200.0, py.datetime(2020, 6, 19))];
    for (const esOption of this.esOptions) {
      if (!py.contains(this.expectedContracts, esOption)) {
        throw Object.assign(new Error(`Contract ${esOption} was not found in the chain`), { name: "AssertionError" });
      }
    }
    this.schedule.on(this.dateRules.tomorrow, this.timeRules.afterMarketOpen(this.es19m20, 1), this.scheduleCallbackBuy.bind(this));
  }

  scheduleCallbackBuy() {
    this.marketOrder(this.esOptions[0], 1);
    this.marketOrder(this.esOptions[1], -1);
  }

  onEndOfAlgorithm() {
    if (this.portfolio.invested) {
      throw Object.assign(new Error(`Expected no holdings at end of algorithm, but are invested in: ${py.list(py.list(py.keys(this.portfolio)).map((i: any) => py.str(i.id))).join(", ")}`), { name: "AssertionError" });
    }
  }
}
