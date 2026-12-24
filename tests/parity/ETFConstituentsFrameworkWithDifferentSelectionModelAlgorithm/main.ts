// Port of Algorithm.Python/ETFConstituentsFrameworkWithDifferentSelectionModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentsFrameworkWithDifferentSelectionModelAlgorithm.cs.
import { ETFConstituentsFrameworkAlgorithm } from '../ETFConstituentsFrameworkAlgorithm/main';

export class ETFConstituentsFrameworkWithDifferentSelectionModelAlgorithm extends ETFConstituentsFrameworkAlgorithm {
  initialize() {
    super.initialize();
    this.setUniverseSelection(new ETFConstituentsUniverseSelectionModel("SPY", this.universeSettings, this.etfConstituentsFilter.bind(this)));
  }
}
