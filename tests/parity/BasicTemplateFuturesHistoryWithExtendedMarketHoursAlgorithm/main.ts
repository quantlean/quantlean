// Port of Algorithm.Python/BasicTemplateFuturesHistoryWithExtendedMarketHoursAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesHistoryWithExtendedMarketHoursAlgorithm.cs.
import { BasicTemplateFuturesHistoryAlgorithm } from '../BasicTemplateFuturesHistoryAlgorithm/main';

export class BasicTemplateFuturesHistoryWithExtendedMarketHoursAlgorithm extends BasicTemplateFuturesHistoryAlgorithm {
  getExtendedMarketHours() {
    return true;
  }

  getExpectedHistoryCallCount() {
    return 49;
  }
}
