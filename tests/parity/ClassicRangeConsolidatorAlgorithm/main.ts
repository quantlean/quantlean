// Port of Algorithm.Python/ClassicRangeConsolidatorAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ClassicRangeConsolidatorAlgorithm.cs.
import { RangeConsolidatorAlgorithm } from '../RangeConsolidatorAlgorithm/main';

export class ClassicRangeConsolidatorAlgorithm extends RangeConsolidatorAlgorithm {
  createRangeConsolidator() {
    return new ClassicRangeConsolidator(this.getRange());
  }

  onDataConsolidated(sender: object, rangeBar: RangeBar): void {
    super.onDataConsolidated(sender, rangeBar);
    if (rangeBar.volume === 0) {
      throw Object.assign(new Error("All RangeBar's should have non-zero volume, but this doesn't"), { name: "AssertionError" });
    }
  }
}
