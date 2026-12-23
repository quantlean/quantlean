// Port of Algorithm.Python/OptionPriceModelForSupportedEuropeanOptionTimeSpanWarmupRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionPriceModelForSupportedEuropeanOptionTimeSpanWarmupRegressionAlgorithm.cs.
import { OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm } from '../OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm/main';

export class OptionPriceModelForSupportedEuropeanOptionTimeSpanWarmupRegressionAlgorithm extends OptionPriceModelForSupportedEuropeanOptionRegressionAlgorithm {
  initialize() {
    super.initialize();
    // We want to match the start time of the base algorithm. SPX index options data time zone is chicago, algorithm time zone is new york (default).
    // Base algorithm warmup is 7 bars of daily resolution starting at 23 PM new york time of T-1. So to match the same start time
    // we go back 9 days + 23 hours, we need to account for a single weekend. This is calculated by 'Time.GET_START_TIME_FOR_TRADE_BARS'
    this.setWarmup(TimeSpan.fromHours(((24 * 9) + 23)));
  }
}
