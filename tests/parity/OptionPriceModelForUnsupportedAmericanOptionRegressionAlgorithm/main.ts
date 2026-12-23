// Port of Algorithm.Python/OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm.cs.
import { OptionPriceModelForOptionStylesBaseRegressionAlgorithm } from '../_lib/OptionPriceModelForOptionStylesBaseRegressionAlgorithm';

export class OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm extends OptionPriceModelForOptionStylesBaseRegressionAlgorithm {
  initialize() {
    let option: any;
    this.setStartDate(2014, 6, 9);
    this.setEndDate(2014, 6, 9);
    option = this.addOption("AAPL", Resolution.Minute);
    option.setFilter((u: any) => u.standardsOnly().strikes(-1, 1).expiration(0, 35));
    // BlackScholes model does not support American style options
    option.priceModel = OptionPriceModels.QuantLib.blackScholes();
    this.setWarmup(2, Resolution.Daily);
    this.init(option, false);
  }
}
