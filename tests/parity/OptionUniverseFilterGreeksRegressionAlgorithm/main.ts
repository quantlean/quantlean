// Port of Algorithm.Python/OptionUniverseFilterGreeksRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionUniverseFilterGreeksRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class OptionUniverseFilterGreeksRegressionAlgorithm extends QCAlgorithm {
  declare _maxDelta: any;
  declare _maxGamma: any;
  declare _maxIv: any;
  declare _maxOpenInterest: any;
  declare _maxRho: any;
  declare _maxTheta: any;
  declare _maxVega: any;
  declare _minDelta: any;
  declare _minGamma: any;
  declare _minIv: any;
  declare _minOpenInterest: any;
  declare _minRho: any;
  declare _minTheta: any;
  declare _minVega: any;
  declare optionChainReceived: any;
  declare optionSymbol: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 24);
    this.setCash(100000);
    const underlyingTicker = "GOOG";
    this.addEquity(underlyingTicker);
    const option = this.addOption(underlyingTicker);
    this.optionSymbol = option.symbol;
    this._minDelta = 0.5;
    this._maxDelta = 1.5;
    this._minGamma = 0.0001;
    this._maxGamma = 0.0006;
    this._minVega = 0.01;
    this._maxVega = 1.5;
    this._minTheta = -730.0;
    this._maxTheta = -182.5;
    this._minRho = 0.5;
    this._maxRho = 3.0;
    this._minIv = 1.0;
    this._maxIv = 3.0;
    this._minOpenInterest = 100;
    this._maxOpenInterest = 500;
    option.setFilter(this.mainFilter.bind(this));
    this.optionChainReceived = false;
  }

  mainFilter(universe: OptionFilterUniverse) {
    const totalContracts = py.len(py.list(universe));
    const filteredUniverse = this.optionFilter(universe);
    const filteredContracts = py.len(py.list(filteredUniverse));
    if (py.eq(filteredContracts, totalContracts)) {
      throw Object.assign(new Error(`Expected filtered universe to have less contracts than original universe. Filtered contracts count (${filteredContracts}) is equal to total contracts count (${totalContracts})`), { name: "AssertionError" });
    }
    return filteredUniverse;
  }

  optionFilter(universe: OptionFilterUniverse) {
    return universe.delta(this._minDelta, this._maxDelta).gamma(this._minGamma, this._maxGamma).vega(this._minVega, this._maxVega).theta(this._minTheta, this._maxTheta).rho(this._minRho, this._maxRho).impliedVolatility(this._minIv, this._maxIv).openInterest(this._minOpenInterest, this._maxOpenInterest);
    // Note: there are also shortcuts for these filter methods:
    /** return universe             .d(self._min_delta, self._max_delta)             .g(self._min_gamma, self._max_gamma)             .v(self._min_vega, self._max_vega)             .t(self._min_theta, self._max_theta)             .r(self._min_rho, self._max_rho)             .iv(self._min_iv, self._max_iv)             .oi(self._min_open_interest, self._max_open_interest) */
    return null as any; // Python falls through to None
  }

  onData(slice: Slice) {
    const chain = py.get(slice.optionChains, this.optionSymbol);
    if ((chain && py.len(chain.contracts) > 0)) {
      this.optionChainReceived = true;
    }
  }

  onEndOfAlgorithm() {
    if (!this.optionChainReceived) {
      throw Object.assign(new Error("Option chain was not received."), { name: "AssertionError" });
    }
  }
}
