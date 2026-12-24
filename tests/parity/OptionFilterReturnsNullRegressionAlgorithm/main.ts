// Port of Algorithm.Python/OptionFilterReturnsNullRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionFilterReturnsNullRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionFilterReturnsNullRegressionAlgorithm extends QCAlgorithm {
  underlyingTicker: any = "GOOG";
  declare _optionChainReceived: any;
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const equity = this.addEquity(this.underlyingTicker);
    const option = this.addOption(this.underlyingTicker);
    this.optionSymbol = option.symbol;
    this._optionChainReceived = false;
    // set our strike/expiry filter for this option chain without returning the universe:
    // it is modified in place by the filter methods, returning it is only necessary for chaining
    option.setFilter(this._optionFilter.bind(this));
    // use the underlying equity as the benchmark
    this.setBenchmark(equity.symbol);
  }

  _optionFilter(universe: OptionFilterUniverse) {
    universe.standardsOnly().strikes(-2, +2).expiration(0, 180);
  }

  onData(slice: Slice) {
    if ((this.portfolio.invested || !py.truthy(this.isMarketOpen(this.optionSymbol)))) {
      return;
    }
    const chain = py.get(slice.optionChains, this.optionSymbol);
    if (!chain) {
      return;
    }
    this._optionChainReceived = true;
    // we find at the money (ATM) put contract with farthest expiration
    const contracts = py.sorted(py.sorted(py.sorted(chain, (x: any) => py.abs((chain.underlying.price - x.strike))), (x: any) => x.expiry, true), (x: any) => x.right, true);
    // if found, trade it
    if (py.len(contracts) === 0) {
      return;
    }
    const symbol = contracts[0].symbol;
    this.marketOrder(symbol, 1);
    this.marketOnCloseOrder(symbol, -1);
  }

  onEndOfAlgorithm() {
    if (!this._optionChainReceived) {
      throw new Error("The option filter did not select any contracts");
    }
  }
}
