// Port of Algorithm.Python/AddOptionUniverseSelectionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AddOptionUniverseSelectionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AddOptionUniverseSelectionModelRegressionAlgorithm extends QCAlgorithm {
  declare optionCount: any;

  initialize() {
    this.setStartDate(2014, 6, 5);
    this.setEndDate(2014, 6, 6);
    this.optionCount = 0;
    this.universeSettings.resolution = Resolution.Minute;
    this.setUniverseSelection(new OptionUniverseSelectionModel(py.timedelta({ days: 1 }), this.selectOptionChainSymbols.bind(this)));
  }

  selectOptionChainSymbols(utcTime: any) {
    const newYorkTime = Extensions.convertFromUtc(utcTime, TimeZones.NewYork);
    if (py.dateOf(newYorkTime) < py.dateOf(py.datetime(2014, 6, 6))) {
      return [QCSymbol.create("TWX", SecurityType.Option, Market.USA)];
    }
    if (py.dateOf(newYorkTime) >= py.dateOf(py.datetime(2014, 6, 6))) {
      return [QCSymbol.create("AAPL", SecurityType.Option, Market.USA)];
    }
    return null as any; // Python falls through to None
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    let symbol: any;
    if (py.len(changes.addedSecurities) > 0) {
      for (const security of py.iter(changes.addedSecurities)) {
        symbol = (security.symbol.underlying ? security.symbol.underlying : security.symbol);
        if ((symbol.value !== "AAPL" && symbol.value !== "TWX")) {
          throw new RegressionTestException(`Unexpected security ${security.symbol}`);
        }
        if (security.symbol.securityType === SecurityType.Option) {
          this.optionCount += 1;
        }
      }
    }
  }

  onEndOfAlgorithm() {
    if (py.len(this.activeSecurities) === 0) {
      throw new RegressionTestException("No active securities found. Expected at least one active security");
    }
    if (this.optionCount === 0) {
      throw new RegressionTestException("The option count should be greater than 0");
    }
  }
}
