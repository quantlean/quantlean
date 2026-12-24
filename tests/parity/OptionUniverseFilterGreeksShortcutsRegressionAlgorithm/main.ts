// Port of Algorithm.Python/OptionUniverseFilterGreeksShortcutsRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/OptionUniverseFilterGreeksShortcutsRegressionAlgorithm.cs.
import { OptionUniverseFilterGreeksRegressionAlgorithm } from '../OptionUniverseFilterGreeksRegressionAlgorithm/main';

export class OptionUniverseFilterGreeksShortcutsRegressionAlgorithm extends OptionUniverseFilterGreeksRegressionAlgorithm {
  optionFilter(universe: OptionFilterUniverse) {
    return universe.d(this._minDelta, this._maxDelta).g(this._minGamma, this._maxGamma).v(this._minVega, this._maxVega).t(this._minTheta, this._maxTheta).r(this._minRho, this._maxRho).iv(this._minIv, this._maxIv).oi(this._minOpenInterest, this._maxOpenInterest);
  }
}
