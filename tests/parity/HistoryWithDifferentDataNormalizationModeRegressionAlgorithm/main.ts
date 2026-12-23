// py2ts: manual — pandas DataFrame logic of the Python version is written over the managed enumerables; expected statistics: Algorithm.CSharp/HistoryWithDifferentDataNormalizationModeRegressionAlgorithm.cs
import * as py from '../_prelude/py';

export class HistoryWithDifferentDataNormalizationModeRegressionAlgorithm extends QCAlgorithm {
  declare aaplEquitySymbol: QCSymbol;
  declare esFutureSymbol: QCSymbol;

  initialize(): void {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2014, 1, 1);
    this.aaplEquitySymbol = this.addEquity("AAPL", Resolution.Daily).symbol;
    this.esFutureSymbol = this.addFuture(Futures.Indices.SP500EMini, Resolution.Daily).symbol;
  }

  onEndOfAlgorithm(): void {
    const equityDataNormalizationModes = [DataNormalizationMode.Raw, DataNormalizationMode.Adjusted, DataNormalizationMode.SplitAdjusted];
    this.checkHistoryResultsForDataNormalizationModes(this.aaplEquitySymbol, this.startDate, this.endDate, Resolution.Daily, equityDataNormalizationModes);
    const futureDataNormalizationModes = [DataNormalizationMode.Raw, DataNormalizationMode.BackwardsRatio, DataNormalizationMode.BackwardsPanamaCanal, DataNormalizationMode.ForwardPanamaCanal];
    this.checkHistoryResultsForDataNormalizationModes(this.esFutureSymbol, this.startDate, this.endDate, Resolution.Daily, futureDataNormalizationModes);
  }

  checkHistoryResultsForDataNormalizationModes(symbol: QCSymbol, start: Date, end: Date, resolution: Resolution, dataNormalizationModes: DataNormalizationMode[]): void {
    // Python: history([symbol], start, end, resolution, data_normalization_mode=x).loc[symbol].close for each mode
    const historyResults: number[][] = dataNormalizationModes.map((mode) =>
      py.list(this.history([symbol], start, end, resolution, undefined, undefined, undefined, mode))
        .map((slice: Slice) => py.list(slice.bars.values)[0].close));
    if (historyResults.some((x) => x.length === 0 || x.length !== historyResults[0].length)) {
      throw Object.assign(new Error(`History results for ${symbol} have different number of bars`), { name: "AssertionError" });
    }
    // Check that, for each history result, close prices at each time are different for these securities (AAPL and ES)
    for (let j = 0; j < historyResults[0].length; j++) {
      const closePrices = new Set(historyResults.map((series) => series[j]));
      if (closePrices.size !== dataNormalizationModes.length) {
        throw Object.assign(new Error(`History results for ${symbol} have different close prices at the same time`), { name: "AssertionError" });
      }
    }
  }
}
