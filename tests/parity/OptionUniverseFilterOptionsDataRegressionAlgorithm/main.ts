// Port of Algorithm.Python/OptionUniverseFilterOptionsDataRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionUniverseFilterOptionsDataRegressionAlgorithm.cs.
import * as py from '../_prelude/py';
import { OptionUniverseFilterGreeksRegressionAlgorithm } from '../OptionUniverseFilterGreeksRegressionAlgorithm/main';

export class OptionUniverseFilterOptionsDataRegressionAlgorithm extends OptionUniverseFilterGreeksRegressionAlgorithm {
  /** return universe             .delta(self._min_delta, self._max_delta)             .gamma(self._min_gamma, self._max_gamma)             .vega(self._min_vega, self._max_vega)             .theta(self._min_theta, self._max_theta)             .rho(self._min_rho, self._max_rho)             .implied_volatility(self._min_iv, self._max_iv)             .open_interest(self._min_open_interest, self._max_open_interest) */
  optionFilter(universe: OptionFilterUniverse) {
    // This contracts list will already be filtered by the strikes and expirations,
    // since those filters were applied before this one.
    return universe.contracts((contracts: any) => py.list(contracts).filter((contract: any) => (contract.greeks.delta > this._minDelta && contract.greeks.delta < this._maxDelta && contract.greeks.gamma > this._minGamma && contract.greeks.gamma < this._maxGamma && contract.greeks.vega > this._minVega && contract.greeks.vega < this._maxVega && contract.greeks.theta > this._minTheta && contract.greeks.theta < this._maxTheta && contract.greeks.rho > this._minRho && contract.greeks.rho < this._maxRho && contract.impliedVolatility > this._minIv && contract.impliedVolatility < this._maxIv && contract.openInterest > this._minOpenInterest && contract.openInterest < this._maxOpenInterest)).map((contract: any) => contract));
  }
}
