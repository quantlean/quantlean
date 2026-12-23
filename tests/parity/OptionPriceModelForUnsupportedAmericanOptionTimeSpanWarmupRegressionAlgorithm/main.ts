// Port of Algorithm.Python/OptionPriceModelForUnsupportedAmericanOptionTimeSpanWarmupRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForUnsupportedAmericanOptionTimeSpanWarmupRegressionAlgorithm.cs.
import { OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm } from '../OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm/main';

export class OptionPriceModelForUnsupportedAmericanOptionTimeSpanWarmupRegressionAlgorithm extends OptionPriceModelForUnsupportedAmericanOptionRegressionAlgorithm {
  initialize() {
    super.initialize();
    // We want to match the start time of the base algorithm: Base algorithm warmup is 2 bars of daily resolution.
    // So to match the same start time we go back 4 days, we need to account for a single weekend. This is calculated by 'Time.GET_START_TIME_FOR_TRADE_BARS'
    this.setWarmup(TimeSpan.fromDays(4));
  }
}
