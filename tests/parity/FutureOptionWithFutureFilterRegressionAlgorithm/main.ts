// Port of Algorithm.Python/FutureOptionWithFutureFilterRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionWithFutureFilterRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { FutureOptionContinuousFutureRegressionAlgorithm } from '../FutureOptionContinuousFutureRegressionAlgorithm/main';

export class FutureOptionWithFutureFilterRegressionAlgorithm extends FutureOptionContinuousFutureRegressionAlgorithm {
  /** Set future filter for specific contracts */
  setFilter() {
    this.future.setFilter(0, 368);
  }

  validateOptionChains(slice: Slice) {
    let futureContractsWithOptionChains: any;
    let chain: any;
    futureContractsWithOptionChains = 0;
    for (const futureChain of py.values(slice.futureChains)) {
      for (const futureContract of py.iter(futureChain)) {
        if (py.contains(slice.optionChains, futureContract.symbol)) {
          chain = py.getItem(slice.optionChains, futureContract.symbol);
          if (py.len(chain) === 0) {
            throw new RegressionTestException(py.format("Expected at least one option contract for {}", chain.symbol));
          }
          futureContractsWithOptionChains += 1;
        }
      }
    }
    if (futureContractsWithOptionChains < 1) {
      throw new RegressionTestException(py.format("Expected at least two future contracts with option chains, but found {}", futureContractsWithOptionChains));
    }
  }
}
