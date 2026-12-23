// Port of Algorithm.Python/BasicTemplateFuturesWithExtendedMarketDailyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesWithExtendedMarketDailyAlgorithm.cs.
import { BasicTemplateFuturesDailyAlgorithm } from '../BasicTemplateFuturesDailyAlgorithm/main';

export class BasicTemplateFuturesWithExtendedMarketDailyAlgorithm extends BasicTemplateFuturesDailyAlgorithm {
  getExtendedMarketHours() {
    return true;
  }
}
