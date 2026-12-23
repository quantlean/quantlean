// Port of Algorithm.Python/FutureOptionMultipleContractsInDifferentContractMonthsWithSameUnderlyingFutureRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionMultipleContractsInDifferentContractMonthsWithSameUnderlyingFutureRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionMultipleContractsInDifferentContractMonthsWithSameUnderlyingFutureRegressionAlgorithm extends QCAlgorithm {
  declare expectedSymbols: any;

  initialize() {
    this.expectedSymbols = new Map([[this._createOption(py.datetime(2020, 3, 26), OptionRight.Call, 1650.0), false], [this._createOption(py.datetime(2020, 3, 26), OptionRight.Put, 1540.0), false], [this._createOption(py.datetime(2020, 2, 25), OptionRight.Call, 1600.0), false], [this._createOption(py.datetime(2020, 2, 25), OptionRight.Put, 1545.0), false]]);
    // Required for FOPs to use extended hours, until GH #6491 is addressed
    this.universeSettings.extendedMarketHours = true;
    this.setStartDate(2020, 1, 4);
    this.setEndDate(2020, 1, 6);
    const goldFutures = this.addFuture("GC", Resolution.Minute, Market.COMEX, undefined, undefined, true);
    goldFutures.setFilter(0, 365);
    this.addFutureOption(goldFutures.symbol);
  }

  onData(data: Slice) {
    let invested: any;
    for (const symbol of py.keys(data.quoteBars)) {
      if ((py.contains(this.expectedSymbols, symbol) && py.truthy(this.isInRegularHours(symbol)))) {
        invested = py.getItem(this.expectedSymbols, symbol);
        if (!py.truthy(invested)) {
          this.marketOrder(symbol, 1);
        }
        py.setItem(this.expectedSymbols, symbol, true);
      }
    }
  }

  onEndOfAlgorithm() {
    const notEncountered = py.list(py.items(this.expectedSymbols)).filter(([k, v]: any) => !py.truthy(v)).map(([k, v]: any) => py.str(k));
    if (py.any(notEncountered)) {
      throw Object.assign(new Error(`Expected all Symbols encountered and invested in, but the following were not found: ${py.list(notEncountered).join(", ")}`), { name: "AssertionError" });
    }
    if (!this.portfolio.invested) {
      throw Object.assign(new Error("Expected holdings at the end of algorithm, but none were found."), { name: "AssertionError" });
    }
  }

  isInRegularHours(symbol: any) {
    return py.getItem(this.securities, symbol).exchange.exchangeOpen;
  }

  _createOption(expiry: Date, optionRight: OptionRight, strikePrice: number) {
    return QCSymbol.createOption(QCSymbol.createFuture("GC", Market.COMEX, py.datetime(2020, 4, 28)), Market.COMEX, OptionStyle.American, optionRight, strikePrice, expiry);
  }
}
