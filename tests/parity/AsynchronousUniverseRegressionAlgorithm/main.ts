// Port of Algorithm.Python/AsynchronousUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AsynchronousUniverseRegressionAlgorithm.cs.
import { FundamentalRegressionAlgorithm } from '../FundamentalRegressionAlgorithm/main';

export class AsynchronousUniverseRegressionAlgorithm extends FundamentalRegressionAlgorithm {
  initialize() {
    super.initialize();
    this.universeSettings.asynchronous = true;
  }
}
