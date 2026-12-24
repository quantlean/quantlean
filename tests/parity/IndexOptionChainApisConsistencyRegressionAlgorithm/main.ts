// Port of Algorithm.Python/IndexOptionChainApisConsistencyRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/IndexOptionChainApisConsistencyRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionChainApisConsistencyRegressionAlgorithm } from '../OptionChainApisConsistencyRegressionAlgorithm/main';

export class IndexOptionChainApisConsistencyRegressionAlgorithm extends OptionChainApisConsistencyRegressionAlgorithm {
  getTestDate() {
    return py.datetime(2021, 1, 4);
  }

  getOption() {
    return this.addIndexOption("SPX");
  }
}
