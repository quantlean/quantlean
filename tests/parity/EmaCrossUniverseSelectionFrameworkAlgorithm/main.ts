// Port of Algorithm.Python/EmaCrossUniverseSelectionFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/EmaCrossUniverseSelectionFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

/** Framework algorithm that uses the EmaCrossUniverseSelectionModel to select the universe based on a moving average cross. */
export class EmaCrossUniverseSelectionFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    this.setStartDate(2013, 1, 1);
    this.setEndDate(2015, 1, 1);
    this.setCash(100000);
    const fastPeriod = 100;
    const slowPeriod = 300;
    const count = 10;
    this.universeSettings.leverage = 2.0;
    this.universeSettings.resolution = Resolution.Daily;
    this.setUniverseSelection(new EmaCrossUniverseSelectionModel(fastPeriod, slowPeriod, count));
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 }), null!, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
  }
}
