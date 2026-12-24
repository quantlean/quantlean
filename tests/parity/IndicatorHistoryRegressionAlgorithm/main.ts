// py2ts: manual — the Python version prints the pandas data_frame and reads indicator properties dynamically; written over the
// managed IndicatorHistory API like the C# version. Expected statistics: Algorithm.CSharp/IndicatorHistoryRegressionAlgorithm.cs
import * as py from '../_prelude/py';

/** Regression algorithm asserting the behavior of the indicator history api */
export class IndicatorHistoryRegressionAlgorithm extends QCAlgorithm {
  declare _symbol: QCSymbol;
  declare bollingerBands: BollingerBands;

  initialize(): void {
    this.setStartDate(2013, 1, 1);
    this.setEndDate(2014, 12, 31);
    this._symbol = this.addEquity("SPY", Resolution.Daily).symbol;
  }

  onData(slice: Slice): void {
    this.bollingerBands = new BollingerBands("BB", 20, 2.0, MovingAverageType.Simple);
    if (this.bollingerBands.window.isReady) {
      throw Object.assign(new Error("Unexpected ready bollinger bands state"), { name: "ValueError" });
    }
    const indicatorHistory = this.indicatorHistory(this.bollingerBands, this._symbol, 50);
    this.debug(`indicatorHistory: ${indicatorHistory}`);
    // Python: self.debug(f"data_frame: {indicatorHistory.data_frame}") — no DataFrame on this side
    if (!this.bollingerBands.window.isReady) {
      throw Object.assign(new Error("Unexpected not ready bollinger bands state"), { name: "ValueError" });
    }
    // we ask for 50 data points
    if (indicatorHistory.count !== 50) {
      throw Object.assign(new Error(`Unexpected indicators values ${indicatorHistory.count}`), { name: "ValueError" });
    }
    for (const indicatorDataPoints of indicatorHistory) {
      const middleBand = indicatorDataPoints.get("MiddleBand"); // Python: indicatorDataPoints["middle_band"] (snake_case is mapped by the Python wrapper)
      this.debug(`BB @${indicatorDataPoints.current}: middle_band: ${middleBand} upper_band: ${indicatorDataPoints.get("UpperBand")}`);
      if (indicatorDataPoints.current.value === 0) { // Python: indicatorDataPoints == 0 (implicit decimal conversion of Current.Value)
        throw Object.assign(new Error(`Unexpected indicators point ${indicatorDataPoints}`), { name: "ValueError" });
      }
    }
    const currentValues = py.list(indicatorHistory.current);
    if (currentValues.length !== 50 || currentValues.filter((x) => x.value === 0).length > 0) {
      throw Object.assign(new Error(`Unexpected indicators current values ${currentValues.length}`), { name: "ValueError" });
    }
    const upperBandPoints = py.list(indicatorHistory.get("UpperBand")); // Python: indicatorHistory["upper_band"]
    if (upperBandPoints.length !== 50 || upperBandPoints.filter((x) => x.value === 0).length > 0) {
      throw Object.assign(new Error(`Unexpected indicators upperBandPoints values ${upperBandPoints.length}`), { name: "ValueError" });
    }
    // We are done now!
    this.quit();
  }
}
