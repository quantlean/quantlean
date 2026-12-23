// Port of Algorithm.Python/OptionPriceModelForUnsupportedEuropeanOptionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForUnsupportedEuropeanOptionRegressionAlgorithm.cs.
import { OptionPriceModelForOptionStylesBaseRegressionAlgorithm } from '../_lib/OptionPriceModelForOptionStylesBaseRegressionAlgorithm';

export class OptionPriceModelForUnsupportedEuropeanOptionRegressionAlgorithm extends OptionPriceModelForOptionStylesBaseRegressionAlgorithm {
  initialize() {
    let option: any;
    this.setStartDate(2021, 1, 14);
    this.setEndDate(2021, 1, 14);
    option = this.addIndexOption("SPX", Resolution.Hour);
    // BaroneAdesiWhaley model does not support European style options
    option.priceModel = OptionPriceModels.QuantLib.baroneAdesiWhaley();
    this.setWarmup(7, Resolution.Daily);
    this.init(option, false);
  }
}
