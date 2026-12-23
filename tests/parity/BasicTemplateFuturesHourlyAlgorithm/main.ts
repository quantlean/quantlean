// Port of Algorithm.Python/BasicTemplateFuturesHourlyAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesHourlyAlgorithm.cs.
import { BasicTemplateFuturesDailyAlgorithm } from '../BasicTemplateFuturesDailyAlgorithm/main';

export class BasicTemplateFuturesHourlyAlgorithm extends BasicTemplateFuturesDailyAlgorithm {
  getResolution() {
    return Resolution.Hour;
  }
}
