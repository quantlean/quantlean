// Port of Algorithm.Python/EmaCrossUniverseSelectionAlgorithm.py (draft by scripts/py2ts.py, then hand edited; py2ts: manual). Expected statistics: Algorithm.CSharp/EmaCrossUniverseSelectionAlgorithm.cs.
// The C# original is the reference (its statistics come from the native, unpatched LEAN on the generated data in
// tests/regression/synthetic-data); where the Python twin diverges from it, this port follows the C#:
//   - the C# stores the SecurityChanges and trades in OnData (at every OnData after the first change, the field is never reset); the Python trades in on_securities_changed
//   - the C# selection does not log the selected symbols
import * as py from '../_prelude/py';

class SelectionData {
  fast = new ExponentialMovingAverage(100);
  slow = new ExponentialMovingAverage(300);

  /** computes an objective score of how much larger the fast is than the slow */
  get scaledDelta(): number {
    const fast = this.fast.current.value;
    const slow = this.slow.current.value;
    return (fast - slow) / ((fast + slow) / 2);
  }

  /** updates the EMA100 and EMA300 indicators, returning true when they're both ready */
  update(time: Date, value: number): boolean {
    // as in the C#, && short-circuits: the slow average only starts updating once the fast one is ready
    return this.fast.update(time, value) && this.slow.update(time, value);
  }
}

export class EmaCrossUniverseSelectionAlgorithm extends QCAlgorithm {
  // tolerance to prevent bouncing
  static readonly Tolerance = 0.01;
  static readonly Count = 10;
  // use Buffer+Count to leave a little in cash
  static readonly TargetPercent = 0.1;
  declare _changes: SecurityChanges | null;
  declare _averages: Map<string, SelectionData>;

  initialize() {
    this._changes = null;
    this._averages = new Map();
    this.universeSettings.leverage = 2.0;
    this.universeSettings.resolution = Resolution.Daily;
    this.setStartDate(2010, 1, 1);
    this.setEndDate(2015, 1, 1);
    this.setCash(100 * 1000);
    this.addUniverse((coarse: any) => {
      const selected: { symbol: QCSymbol; scaledDelta: number }[] = [];
      for (const cf of py.iter(coarse)) {
        // grab the SelectionData instance for this symbol
        const key = py.str(cf.symbol.id);
        let avg = this._averages.get(key);
        if (!avg) { avg = new SelectionData(); this._averages.set(key, avg); }
        // Update returns true when the indicators are ready, so don't accept until they are
        if (!avg.update(cf.endTime, cf.adjustedPrice)) continue;
        // only pick symbols that have their 100 day ema over their 300 day ema
        if (!(avg.fast.current.value > avg.slow.current.value * (1 + EmaCrossUniverseSelectionAlgorithm.Tolerance))) continue;
        selected.push({ symbol: cf.symbol, scaledDelta: avg.scaledDelta });
      }
      // prefer symbols with a larger delta by percentage between the two averages; return 'Count' symbols
      return py.sorted(selected, (x) => x.scaledDelta, true).slice(0, EmaCrossUniverseSelectionAlgorithm.Count).map((x) => x.symbol);
    });
  }

  onData(slice: Slice) {
    // the C# keeps the last SecurityChanges and acts on it at every OnData: it never resets the field
    if (this._changes === null) return;
    // liquidate securities removed from our universe
    for (const security of py.iter(this._changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    // we'll simply go long each security we added to the universe
    for (const security of py.iter(this._changes.addedSecurities)) {
      this.setHoldings(security.symbol, EmaCrossUniverseSelectionAlgorithm.TargetPercent);
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    this._changes = changes;
  }
}
