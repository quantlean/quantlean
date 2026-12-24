// Port of Algorithm.Python/BasicTemplateFuturesFrameworkWithExtendedMarketAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/BasicTemplateFuturesFrameworkWithExtendedMarketAlgorithm.cs.
import { BasicTemplateFuturesFrameworkAlgorithm } from '../BasicTemplateFuturesFrameworkAlgorithm/main';

export class BasicTemplateFuturesFrameworkWithExtendedMarketAlgorithm extends BasicTemplateFuturesFrameworkAlgorithm {
  getExtendedMarketHours() {
    return true;
  }
}
