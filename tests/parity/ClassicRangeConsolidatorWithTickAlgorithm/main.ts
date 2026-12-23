// Port of Algorithm.Python/ClassicRangeConsolidatorWithTickAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ClassicRangeConsolidatorWithTickAlgorithm.cs.
import { RangeConsolidatorWithTickAlgorithm } from '../RangeConsolidatorWithTickAlgorithm/main';

export class ClassicRangeConsolidatorWithTickAlgorithm extends RangeConsolidatorWithTickAlgorithm {
  createRangeConsolidator() {
    return new ClassicRangeConsolidator(this.getRange());
  }

  onDataConsolidated(sender: any, rangeBar: any): void {
    super.onDataConsolidated(sender, rangeBar);
    if (rangeBar.volume === 0) {
      throw Object.assign(new Error("All RangeBar's should have non-zero volume, but this doesn't"), { name: "AssertionError" });
    }
  }
}
