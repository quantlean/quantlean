// Port of Algorithm.Python/CustomUniverseSelectionModelRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CustomUniverseSelectionModelRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CustomUniverseSelectionModelRegressionAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2014, 3, 24);
    this.setEndDate(2014, 4, 7);
    this.universeSettings.resolution = Resolution.Daily;
    this.setUniverseSelection(new MyCustomUniverseSelectionModel());
  }

  /**
   * on_data event is the primary entry point for your algorithm. Each new data point will be pumped in here.
   *
   * Arguments:
   *     data: Slice object keyed by symbol containing the stock data
   */
  onData(data: Slice) {
    if (!this.portfolio.invested) {
      for (const kvp of py.iter(this.activeSecurities)) {
        this.setHoldings(kvp.key, 0.1);
      }
    }
  }
}

export class MyCustomUniverseSelectionModel extends FundamentalUniverseSelectionModel {
  declare _selected: any;

  constructor(universeSettings: any = null) {
    super(universeSettings);
    this._selected = false;
  }

  select(algorithm: any, fundamental: any) {
    if (!this._selected) {
      this._selected = true;
      return [QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)];
    }
    return Universe.Unchanged;
  }
}
