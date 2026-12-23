// Port of Algorithm.Python/OptionChainApisConsistencyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionChainApisConsistencyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionChainApisConsistencyRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    let testDate: any;
    let option: any;
    let optionChainFromAlgorithmApi: any;
    let exchangeTime: any;
    let optionChainFromProviderApi: any;
    let symbol1: any;
    let symbol2: any;
    testDate = this.getTestDate();
    this.setStartDate(testDate);
    this.setEndDate(testDate);
    option = this.getOption();
    optionChainFromAlgorithmApi = py.keys(this.optionChain(option.symbol).contracts);
    exchangeTime = Extensions.convertFromUtc(this.utcTime, option.exchange.timeZone);
    optionChainFromProviderApi = py.list(py.sorted(this.optionChainProvider.getOptionContractList(option.symbol, exchangeTime), null));
    if (py.len(optionChainFromAlgorithmApi) === 0) {
      throw Object.assign(new Error("No options in chain from algorithm API"), { name: "AssertionError" });
    }
    if (py.len(optionChainFromProviderApi) === 0) {
      throw Object.assign(new Error("No options in chain from provider API"), { name: "AssertionError" });
    }
    if (py.len(optionChainFromAlgorithmApi) !== py.len(optionChainFromProviderApi)) {
      throw Object.assign(new Error(`Expected ${py.len(optionChainFromProviderApi)} options in chain from provider API, but got ${py.len(optionChainFromAlgorithmApi)}`), { name: "AssertionError" });
    }
    for (let i = 0; i < py.len(optionChainFromAlgorithmApi); i++) {
      symbol1 = optionChainFromAlgorithmApi[i];
      symbol2 = optionChainFromProviderApi[i];
      if (!py.eq(symbol1, symbol2)) {
        throw Object.assign(new Error(`Expected ${symbol2} in chain from provider API, but got ${symbol1}`), { name: "AssertionError" });
      }
    }
  }

  getTestDate() {
    return py.datetime(2015, 12, 25);
  }

  getOption() {
    return this.addOption("GOOG");
  }
}
