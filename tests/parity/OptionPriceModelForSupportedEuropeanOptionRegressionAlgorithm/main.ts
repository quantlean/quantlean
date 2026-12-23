// Port of Algorithm.Python/OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm.cs.
import { OptionPriceModelForOptionStylesBaseRegressionAlgorithm } from '../_lib/OptionPriceModelForOptionStylesBaseRegressionAlgorithm';

export class OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm extends OptionPriceModelForOptionStylesBaseRegressionAlgorithm {
  initialize() {
    let option: any;
    this.setStartDate(2021, 1, 14);
    this.setEndDate(2021, 1, 14);
    option = this.addIndexOption("SPX", Resolution.Hour);
    // BlackScholes model supports European style options
    option.priceModel = OptionPriceModels.blackScholes();
    this.setWarmup(7, Resolution.Daily);
    this.init(option, true);
  }
}
