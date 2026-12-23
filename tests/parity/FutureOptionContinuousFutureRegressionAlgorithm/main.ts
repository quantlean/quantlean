// Port of Algorithm.Python/FutureOptionContinuousFutureRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FutureOptionContinuousFutureRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class FutureOptionContinuousFutureRegressionAlgorithm extends QCAlgorithm {
  declare _hasAnyOptionChainForMappedSymbol: any;
  declare future: any;

  initialize() {
    this.setStartDate(2020, 1, 4);
    this.setEndDate(2020, 1, 8);
    this.future = this.addFuture(Futures.Indices.SP500EMini, Resolution.Minute, Market.CME);
    this.setFilter();
    this.addFutureOption(this.future.symbol, (universe: any) => universe.strikes(-1, 1));
    this._hasAnyOptionChainForMappedSymbol = false;
  }

  /** Set future filter - override in derived classes for filtered version */
  setFilter() {}

  onData(slice: Slice) {
    if (py.len(slice.optionChains) === 0) {
      return;
    }
    this.validateOptionChains(slice);
    // OptionChain for mapped symbol
    const chain = py.getItem(slice.optionChains, this.future.mapped);
    if ((chain == null || !py.any(chain))) {
      throw new RegressionTestException("No option chain found for mapped symbol during algorithm execution");
    }
    // Mark that we successfully received a non-empty OptionChain for mapped symbol
    this._hasAnyOptionChainForMappedSymbol = true;
  }

  validateOptionChains(slice: Slice) {
    if (py.len(slice.optionChains) !== 1) {
      throw new RegressionTestException("Expected only one option chain for the mapped symbol");
    }
  }

  onEndOfAlgorithm() {
    if (!this._hasAnyOptionChainForMappedSymbol) {
      throw new RegressionTestException("No non-empty option chain found for mapped symbol during algorithm execution");
    }
  }
}
