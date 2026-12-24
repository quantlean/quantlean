// Port of Algorithm.Python/CoarseFineOptionUniverseChainRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CoarseFineOptionUniverseChainRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CoarseFineOptionUniverseChainRegressionAlgorithm extends QCAlgorithm {
  declare _aapl: any;
  declare _changes: any;
  declare _lastEquityAdded: any;
  declare _optionCount: any;
  declare _twx: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 6, 4);
    // TWX is selected the 4th and 5th and aapl after that.
    // If the algo ends on the 6th, TWX subscriptions will not be removed before OnEndOfAlgorithm is called:
    // - 6th: AAPL is selected, TWX is removed but subscriptions are not removed because the securities are invested.
    // - TWX and its options are liquidated.
    // - 7th: Since options universe selection is daily now, TWX subscriptions are removed the next day (7th)
    this.setEndDate(2014, 6, 7);
    this.universeSettings.resolution = Resolution.Minute;
    this._twx = QCSymbol.create("TWX", SecurityType.Equity, Market.USA);
    this._aapl = QCSymbol.create("AAPL", SecurityType.Equity, Market.USA);
    this._lastEquityAdded = null;
    this._changes = SecurityChanges.None;
    this._optionCount = 0;
    const universe = this.addUniverse(this.coarseSelectionFunction.bind(this), this.fineSelectionFunction.bind(this));
    this.addUniverseOptions(universe, this.optionFilterFunction.bind(this));
  }

  optionFilterFunction(universe: OptionFilterUniverse) {
    universe.includeWeeklys().frontMonth();
    const contracts = py.list();
    for (const contract of py.iter(universe)) {
      if (py.len(contracts) === 5) {
        break;
      }
      contracts.push(contract);
    }
    return universe.contracts(contracts);
  }

  coarseSelectionFunction(coarse: any) {
    if (this.time <= py.datetime(2014, 6, 5)) {
      return [this._twx];
    }
    return [this._aapl];
  }

  fineSelectionFunction(fine: any) {
    if (this.time <= py.datetime(2014, 6, 5)) {
      return [this._twx];
    }
    return [this._aapl];
  }

  onData(data: Slice) {
    if ((py.eq(this._changes, SecurityChanges.None) || py.any(py.gen(this._changes.addedSecurities, (security: any) => security.price === 0)))) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this._changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    for (const security of py.iter(this._changes.addedSecurities)) {
      if (!security.symbol.hasUnderlying) {
        this._lastEquityAdded = security.symbol;
      } else {
        if (!py.eq(security.symbol.underlying, this._lastEquityAdded)) {
          throw Object.assign(new Error(`Unexpected symbol added ${security.symbol}`), { name: "ValueError" });
        }
        this._optionCount += 1;
      }
      this.setHoldings(security.symbol, 0.05);
    }
    this._changes = SecurityChanges.None;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    if (py.eq(this._changes, SecurityChanges.None)) {
      this._changes = changes;
      return;
    }
    this._changes = py.add(this._changes, changes);
  }

  onEndOfAlgorithm() {
    if (this._optionCount === 0) {
      throw Object.assign(new Error("Option universe chain did not add any option!"), { name: "ValueError" });
    }
  }
}
