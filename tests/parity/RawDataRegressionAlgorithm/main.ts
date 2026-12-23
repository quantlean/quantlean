// Port of Algorithm.Python/RawDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RawDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

const _ticker = "GOOGL";

const _expectedRawPrices = [1158.72, 1131.97, 1114.28, 1120.15, 1114.51, 1134.89, 1135.1, 571.5, 545.25, 540.63];

export class RawDataRegressionAlgorithm extends QCAlgorithm {
  declare _factorFile: any;
  declare _googl: any;

  initialize() {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 7);
    this.setCash(100000);
    // Set our DataNormalizationMode to raw
    this.universeSettings.dataNormalizationMode = DataNormalizationMode.Raw;
    this._googl = this.addEquity(_ticker, Resolution.Daily).symbol;
    // Get our factor file for this regression
    const dataProvider = new DefaultDataProvider();
    const mapFileProvider = new LocalDiskMapFileProvider();
    mapFileProvider.initialize(dataProvider);
    const factorFileProvider = new LocalDiskFactorFileProvider();
    factorFileProvider.initialize(mapFileProvider, dataProvider);
    // Get our factor file for this regression
    this._factorFile = py.get(factorFileProvider, this._googl);
  }

  onData(data: Slice) {
    let googlData: any;
    let expectedRawPrice: any;
    let dayFactor: any;
    let probableRawPrice: any;
    if (!this.portfolio.invested) {
      this.setHoldings(this._googl, 1);
    }
    if (py.truthy(data.bars.containsKey(this._googl))) {
      googlData = py.getItem(data.bars, this._googl);
      // Assert our volume matches what we expected
      expectedRawPrice = _expectedRawPrices.shift();
      if (!py.eq(expectedRawPrice, googlData.close)) {
        dayFactor = this._factorFile.getPriceFactor(googlData.time, DataNormalizationMode.Adjusted);
        probableRawPrice = (googlData.close / dayFactor); // Undo adjustment
        throw Object.assign(new Error((py.eq(expectedRawPrice, probableRawPrice) ? "Close price was incorrect; it appears to be the adjusted value" : "Close price was incorrect; Data may have changed.")), { name: "AssertionError" });
      }
    }
  }
}
