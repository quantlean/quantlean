// Port of Algorithm.Python/CoarseFundamentalTop3Algorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CoarseFundamentalTop3Algorithm.cs.
import * as py from '../_prelude/py';

export class CoarseFundamentalTop3Algorithm extends QCAlgorithm {
  declare __numberOfSymbols: any;
  declare _changes: any;

  /** Initialise the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized. */
  initialize() {
    this.setStartDate(2014, 3, 24); // Set Start Date
    this.setEndDate(2014, 4, 7); // Set End Date
    this.setCash(50000); // Set Strategy Cash
    // what resolution should the data *added* to the universe be?
    this.universeSettings.resolution = Resolution.Daily;
    // this add universe method accepts a single parameter that is a function that
    // accepts an IEnumerable<CoarseFundamental> and returns IEnumerable<Symbol>
    this.addUniverse(this.coarseSelectionFunction.bind(this));
    this.__numberOfSymbols = 3;
    this._changes = null;
  }

  // sort the data by daily dollar volume and take the top '__number_of_symbols'
  coarseSelectionFunction(coarse: any) {
    const sortedByDollarVolume = py.sorted(coarse, (x: any) => x.dollarVolume, true);
    // return the symbol objects of the top entries from our sorted collection
    return py.list(py.slice(sortedByDollarVolume, null, this.__numberOfSymbols)).map((x: any) => x.symbol);
  }

  onData(data: Slice) {
    this.log(`OnData(${py.str(this.utcTime)}): Keys: ${py.list(py.list(py.keys(data)).map((key: any) => key.value)).join(", ")}`);
    // if we have no changes, do nothing
    if (this._changes == null) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this._changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
      }
    }
    // we want 1/N allocation in each security in our universe
    for (const security of py.iter(this._changes.addedSecurities)) {
      this.setHoldings(security.symbol, (1 / this.__numberOfSymbols));
    }
    this._changes = null;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    this._changes = changes;
    this.log(`OnSecuritiesChanged(${py.str(this.utcTime)}):: ${changes}`);
  }

  onOrderEvent(fill: OrderEvent) {
    this.log(`OnOrderEvent(${py.str(this.utcTime)}):: ${fill}`);
  }
}
