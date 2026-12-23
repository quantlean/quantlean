// Port of Algorithm.Python/OptionPriceModelForSupportedAmericanOptionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForSupportedAmericanOptionRegressionAlgorithm.cs.
import { OptionPriceModelForOptionStylesBaseRegressionAlgorithm } from '../_lib/OptionPriceModelForOptionStylesBaseRegressionAlgorithm';

export class OptionPriceModelForSupportedAmericanOptionRegressionAlgorithm extends OptionPriceModelForOptionStylesBaseRegressionAlgorithm {
  initialize() {
    let option: any;
    this.setStartDate(2014, 6, 9);
    this.setEndDate(2014, 6, 9);
    option = this.addOption("AAPL", Resolution.Minute);
    option.setFilter((u: any) => u.standardsOnly().strikes(-1, 1).expiration(0, 35));
    // BaroneAdesiWhaley model supports American style options
    option.priceModel = OptionPriceModels.QuantLib.baroneAdesiWhaley();
    this.setWarmup(2, Resolution.Daily);
    this.init(option, true);
  }
}
