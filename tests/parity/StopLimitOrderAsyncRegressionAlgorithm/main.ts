// Port of Algorithm.Python/StopLimitOrderAsyncRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/StopLimitOrderAsyncRegressionAlgorithm.cs.
import { StopLimitOrderRegressionAlgorithm } from '../StopLimitOrderRegressionAlgorithm/main';

/** Basic algorithm demonstrating how to place stop limit orders. */
export class StopLimitOrderAsyncRegressionAlgorithm extends StopLimitOrderRegressionAlgorithm {
  asynchronousOrders: any = true;

}
