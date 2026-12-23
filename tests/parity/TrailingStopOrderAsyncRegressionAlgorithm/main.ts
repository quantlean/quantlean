// Port of Algorithm.Python/TrailingStopOrderAsyncRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/TrailingStopOrderAsyncRegressionAlgorithm.cs.
import { TrailingStopOrderRegressionAlgorithm } from '../TrailingStopOrderRegressionAlgorithm/main';

/** Basic algorithm demonstrating how to place trailing stop orders. */
export class TrailingStopOrderAsyncRegressionAlgorithm extends TrailingStopOrderRegressionAlgorithm {
  asynchronousOrders: any = true;

}
