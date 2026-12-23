// Port of Algorithm.Python/ConstituentsUniverseRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ConstituentsUniverseRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class ConstituentsUniverseRegressionAlgorithm extends QCAlgorithm {
  declare _appl: any;
  declare _fb: any;
  declare _qqq: any;
  declare _spy: any;
  declare _step: any;

  initialize() {
    this.setStartDate(2013, 10, 7); // Set Start Date
    this.setEndDate(2013, 10, 11); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    this._appl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this._spy = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this._qqq = QCSymbol.create("QQQ", SecurityType.Equity, Market.USA);
    this._fb = QCSymbol.create("FB", SecurityType.Equity, Market.USA);
    this._step = 0;
    this.universeSettings.resolution = Resolution.Daily;
    const customUniverseSymbol = new QCSymbol(SecurityIdentifier.generateConstituentIdentifier("constituents-universe-qctest", SecurityType.Equity, Market.USA), "constituents-universe-qctest");
    this.addUniverse(new ConstituentsUniverse(customUniverseSymbol, this.universeSettings));
  }

  onData(data: Slice) {
    this._step = (this._step + 1);
    if (this._step === 1) {
      if ((!py.truthy(data.containsKey(this._qqq)) || !py.truthy(data.containsKey(this._appl)))) {
        throw Object.assign(new Error(py.add("Unexpected symbols found, step: ", py.str(this._step))), { name: "ValueError" });
      }
      if (data.count !== 2) {
        throw Object.assign(new Error(py.add("Unexpected data count, step: ", py.str(this._step))), { name: "ValueError" });
      }
      // AAPL will be deselected by the ConstituentsUniverse
      // but it shouldn't be removed since we hold it
      this.setHoldings(this._appl, 0.5);
    } else if (this._step === 2) {
      if (!py.truthy(data.containsKey(this._appl))) {
        throw Object.assign(new Error(py.add("Unexpected symbols found, step: ", py.str(this._step))), { name: "ValueError" });
      }
      if (data.count !== 1) {
        throw Object.assign(new Error(py.add("Unexpected data count, step: ", py.str(this._step))), { name: "ValueError" });
      }
      // AAPL should now be released
      // note: takes one extra loop because the order is executed on market open
      this.liquidate();
    } else if (this._step === 3) {
      if ((!py.truthy(data.containsKey(this._fb)) || !py.truthy(data.containsKey(this._spy)) || !py.truthy(data.containsKey(this._appl)))) {
        throw Object.assign(new Error(py.add("Unexpected symbols found, step: ", py.str(this._step))), { name: "ValueError" });
      }
      if (data.count !== 3) {
        throw Object.assign(new Error(py.add("Unexpected data count, step: ", py.str(this._step))), { name: "ValueError" });
      }
    } else if (this._step === 4) {
      if ((!py.truthy(data.containsKey(this._fb)) || !py.truthy(data.containsKey(this._spy)))) {
        throw Object.assign(new Error(py.add("Unexpected symbols found, step: ", py.str(this._step))), { name: "ValueError" });
      }
      if (data.count !== 2) {
        throw Object.assign(new Error(py.add("Unexpected data count, step: ", py.str(this._step))), { name: "ValueError" });
      }
    }
  }

  onEndOfAlgorithm() {
    if (this._step !== 4) {
      throw Object.assign(new Error(py.add("Unexpected step count: ", py.str(this._step))), { name: "ValueError" });
    }
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const added of py.iter(changes.addedSecurities)) {
      this.log(py.add(`${py.str(this.time)} AddedSecurities `, py.str(added)));
    }
    for (const removed of py.iter(changes.removedSecurities)) {
      this.log(py.add(py.add(`${py.str(this.time)} RemovedSecurities `, py.str(removed)), py.str(this._step)));
      // we are currently notifying the removal of AAPl twice,
      // when deselected and when finally removed (since it stayed pending)
      if (((py.eq(removed.symbol, this._appl) && this._step !== 1 && this._step !== 2) || (py.eq(removed.symbol, this._qqq) && this._step !== 1))) {
        throw Object.assign(new Error(py.add("Unexpected removal step count: ", py.str(this._step))), { name: "ValueError" });
      }
    }
  }
}
