// Port of Algorithm.Python/RangeConsolidatorWithTickAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/RangeConsolidatorWithTickAlgorithm.cs.
import { RangeConsolidatorAlgorithm } from '../RangeConsolidatorAlgorithm/main';

export class RangeConsolidatorWithTickAlgorithm extends RangeConsolidatorAlgorithm {
  getRange() {
    return 5;
  }

  getResolution() {
    return Resolution.Tick;
  }

  setStartAndEndDates() {
    this.setStartDate(2013, 10, 7);
    this.setEndDate(2013, 10, 7);
  }
}
