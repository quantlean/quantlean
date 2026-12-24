// Port of Algorithm.Python/UniverseSelectedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UniverseSelectedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class UniverseSelectedRegressionAlgorithm extends QCAlgorithm {
  declare _universe: any;
  declare selectionCount: any;

  initialize() {
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 3, 27);
    this.universeSettings.resolution = Resolution.Daily;
    this._universe = this.addUniverse(this.selectionFunction.bind(this));
    this.selectionCount = 0;
  }

  selectionFunction(fundamentals: any) {
    let sortedByDollarVolume: any;
    sortedByDollarVolume = py.sorted(fundamentals, (x: any) => x.dollarVolume, true);
    sortedByDollarVolume = py.slice(sortedByDollarVolume, this.selectionCount);
    this.selectionCount = (this.selectionCount + 1);
    // return the symbol objects of the top entries from our sorted collection
    return py.list(py.slice(sortedByDollarVolume, null, this.selectionCount)).map((x: any) => x.symbol);
  }

  onData(data: Slice) {
    if (py.contains(this._universe.selected, QCSymbol.create("TSLA", SecurityType.Equity, Market.USA))) {
      throw Object.assign(new Error(`TSLA shouldn't have been selected`), { name: "ValueError" });
    }
    this.buy(py.next(py.list(this._universe.selected)), 1);
  }

  onEndOfAlgorithm() {
    if (this.selectionCount !== 3) {
      throw Object.assign(new Error(`Unexpected selection count ${this.selectionCount}`), { name: "ValueError" });
    }
    if ((this._universe.selected.count !== 3 || py.eq(this._universe.selected.count, this._universe.members.count))) {
      throw Object.assign(new Error(`Unexpected universe selected count ${this._universe.selected.count}`), { name: "ValueError" });
    }
  }
}
