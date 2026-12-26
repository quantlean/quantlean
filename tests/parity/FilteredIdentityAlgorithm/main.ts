// Port of Algorithm.Python/FilteredIdentityAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/FilteredIdentityAlgorithm.cs.
import * as py from '../_prelude/py';

/** Example algorithm of the Identity indicator with the filtering enhancement */
export class FilteredIdentityAlgorithm extends QCAlgorithm {
  declare _identity: any;
  declare _symbol: any;

  initialize() {
    this.setStartDate(2014, 5, 2); // Set Start Date
    this.setEndDate(this.startDate); // Set End Date
    this.setCash(100000); // Set Strategy Cash
    // Find more symbols here: http://quantconnect.com/data
    const security = this.addForex("EURUSD", Resolution.Tick);
    this._symbol = security.symbol;
    this._identity = this.filteredIdentity(this._symbol, undefined, this.filter.bind(this));
  }

  /**
   * Filter function: True if data is not an instance of Tick. If it is, true if TickType is Trade
   * data -- Data for applying the filter
   */
  filter(data: any) {
    if ((data instanceof Tick)) {
      return data.tickType === TickType.Trade;
    }
    return true;
  }

  onData(data: Slice) {
    if (!this._identity.isReady) {
      return;
    }
    if (!this.portfolio.invested) {
      this.setHoldings(this._symbol, 1);
      this.debug("Purchased Stock");
    }
  }
}
