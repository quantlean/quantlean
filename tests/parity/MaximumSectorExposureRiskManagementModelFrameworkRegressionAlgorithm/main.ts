// Port of Algorithm.Python/MaximumSectorExposureRiskManagementModelFrameworkRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/MaximumSectorExposureRiskManagementModelFrameworkRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { BaseFrameworkRegressionAlgorithm } from '../_lib/BaseFrameworkRegressionAlgorithm';

export class MaximumSectorExposureRiskManagementModelFrameworkRegressionAlgorithm extends BaseFrameworkRegressionAlgorithm {
  initialize() {
    super.initialize();
    // Set requested data resolution
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2014, 2, 1); // Set Start Date
    this.setEndDate(2014, 5, 1); // Set End Date
    // set algorithm framework models
    const tickers = ["AAPL", "MSFT", "GOOG", "AIG", "BAC"];
    this.setUniverseSelection(new FineFundamentalUniverseSelectionModel((coarse: any) => py.list(coarse).filter((x: any) => py.contains(tickers, x.symbol.value)).map((x: any) => x.symbol), (fine: any) => py.list(fine).map((x: any) => x.symbol)));
    // define risk management model such that maximum weight of a single sector be 10%
    // Number of trades changed from 34 to 30 when using the MaximumSectorExposureRiskManagementModel
    this.setRiskManagement(new MaximumSectorExposureRiskManagementModel(0.1));
  }

  onEndOfAlgorithm(): void {}
}
