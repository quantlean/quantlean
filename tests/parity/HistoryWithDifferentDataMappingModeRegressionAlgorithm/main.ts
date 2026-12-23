// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/HistoryWithDifferentDataMappingModeRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class HistoryWithDifferentDataMappingModeRegressionAlgorithm extends QCAlgorithm {
  declare _continuousContractSymbol: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 6);
    this.setEndDate(2014, 1, 1);
    this._continuousContractSymbol = this.addFuture(Futures.Indices.SP500EMini, Resolution.Daily).symbol;
  }

  onEndOfAlgorithm(): void {
    // Python: history([symbol], start, end, Resolution.DAILY, data_mapping_mode=mode).droplevel(0).loc[symbol].close for each mode
    const modes = py.enumValues(DataMappingMode);
    const historyResults: number[][] = modes.map((dataMappingMode) =>
      py.list(this.history([this._continuousContractSymbol], this.startDate, this.endDate, Resolution.Daily, undefined, undefined, dataMappingMode))
        .map((slice: Slice) => py.list(slice.bars.values)[0].close));
    if (historyResults.some((x) => x.length !== historyResults[0].length)) {
      throw Object.assign(new Error("History results bar count did not match"), { name: "AssertionError" });
    }
    // Check that close prices at each time are different for different data mapping modes
    for (let j = 0; j < historyResults[0].length; j++) {
      const closePrices = new Set(historyResults.map((series) => series[j]));
      if (closePrices.size !== modes.length) {
        throw Object.assign(new Error("History results close prices should have been different for each data mapping mode at each time"), { name: "AssertionError" });
      }
    }
  }
}
