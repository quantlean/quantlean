// Port of Algorithm.Python/BasicTemplateFuturesWithExtendedMarketHourlyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesWithExtendedMarketHourlyAlgorithm.cs.
import { BasicTemplateFuturesHourlyAlgorithm } from '../BasicTemplateFuturesHourlyAlgorithm/main';

export class BasicTemplateFuturesWithExtendedMarketHourlyAlgorithm extends BasicTemplateFuturesHourlyAlgorithm {
  getExtendedMarketHours() {
    return true;
  }
}
