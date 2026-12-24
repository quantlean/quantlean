// Port of Algorithm.Python/AutomaticIndicatorDeregistrationOnOptionUniverseSelectionRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/AutomaticIndicatorDeregistrationOnOptionUniverseSelectionRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class AutomaticIndicatorDeregistrationOnOptionUniverseSelectionRegressionAlgorithm extends QCAlgorithm {
  declare _call: any;
  declare _delta: any;
  declare _deltaSamplesAtPutRemoval: any;
  declare _mirroredDelta: any;
  declare _put: any;
  declare _putRemovalDate: any;
  declare _putRemoved: any;

  initialize() {
    this.setStartDate(2015, 12, 24);
    this.setEndDate(2015, 12, 28);
    this.setCash(100000);
    this._putRemovalDate = py.datetime(2015, 12, 25);
    this._call = null;
    this._put = null;
    this._mirroredDelta = null;
    this._delta = null;
    this._putRemoved = false;
    this._deltaSamplesAtPutRemoval = 0;
    this.addEquity("GOOG");
    const option = this.addOption("GOOG");
    option.setFilter(this._filter.bind(this));
  }

  _filter(universe: any) {
    universe = universe.strikes([750]).expiration([py.datetime(2016, 6, 17)]);
    // the put leaves the universe on the removal date, the call stays and keeps getting data on the 28th
    return (py.dateOf(universe.localTime) >= py.dateOf(this._putRemovalDate) ? universe.callsOnly() : universe);
  }

  onSecuritiesChanged(changes: SecurityChanges) {
    for (const security of py.iter(changes.addedSecurities)) {
      if (security.symbol.securityType !== SecurityType.Option) {
        continue;
      }
      if (security.symbol.id.optionRight === OptionRight.Call) {
        this._call = security.symbol;
      } else {
        this._put = security.symbol;
      }
    }
    if ((this._delta == null && this._call != null && this._put != null)) {
      this._mirroredDelta = this.d(this._call, this._put);
      this._delta = this.d(this._call);
    }
    for (const security of py.iter(changes.removedSecurities)) {
      if (py.eq(security.symbol, this._call)) {
        throw new Error("The call should stay in the universe");
      }
      if (py.eq(security.symbol, this._put)) {
        this._onPutRemoved();
      }
    }
  }

  _onPutRemoved() {
    this._putRemoved = true;
    this._deltaSamplesAtPutRemoval = this._delta.samples;
    if (!this._mirroredDelta.isReady) {
      throw new Error("The mirrored delta should have been updated while the put was in the universe");
    }
    if (this._consolidatorCount(this._put) !== 0) {
      throw new Error("The put consolidators should have been removed with the put");
    }
    if ((this._consolidatorCount(this._call) !== 2 || this._consolidatorCount(this._call.underlying) !== 2)) {
      throw new Error("The call and underlying consolidators of both deltas should be kept");
    }
    if ((this._mirroredDelta.consolidators.count !== 2 || this._delta.consolidators.count !== 2)) {
      throw new Error("The deltas should only lose the put consolidator");
    }
  }

  _consolidatorCount(symbol: any) {
    return py.sum(py.gen(this.subscriptionManager.subscriptions, (config: any) => config.consolidators.count, (config: any) => (py.eq(config.symbol, symbol))));
  }

  onEndOfAlgorithm() {
    if (!this._putRemoved) {
      throw new Error("The put should have been removed from the universe");
    }
    if ((this._delta.samples <= this._deltaSamplesAtPutRemoval || py.dateOf(this._delta.current.endTime) <= py.dateOf(this._putRemovalDate))) {
      throw new Error("The delta of the call should keep updating after the put is removed");
    }
  }
}
