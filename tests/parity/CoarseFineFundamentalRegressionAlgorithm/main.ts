// Port of Algorithm.Python/CoarseFineFundamentalRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/CoarseFineFundamentalRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class CoarseFineFundamentalRegressionAlgorithm extends QCAlgorithm {
  declare changes: any;
  declare numberOfSymbolsFine: any;

  initialize() {
    this.setStartDate(2014, 3, 24); // Set Start Date
    this.setEndDate(2014, 4, 7); // Set End Date
    this.setCash(50000); // Set Strategy Cash
    this.universeSettings.resolution = Resolution.Daily;
    // this add universe method accepts two parameters:
    // - coarse selection function: accepts a List[CoarseFundamental] and returns a List[Symbol]
    // - fine selection function: accepts a List[FineFundamental] and returns a List[Symbol]
    this.addUniverse(this.coarseSelectionFunction.bind(this), this.fineSelectionFunction.bind(this));
    this.changes = null;
    this.numberOfSymbolsFine = 2;
  }

  // return a list of three fixed symbol objects
  coarseSelectionFunction(coarse: any) {
    let tickers: any;
    tickers = ["GOOG", "BAC", "SPY"];
    if (py.dateOf(this.time) < py.date(2014, 4, 1)) {
      tickers = ["AAPL", "AIG", "IBM"];
    }
    return py.list(tickers).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
  }

  // sort the data by market capitalization and take the top 'number_of_symbols_fine'
  fineSelectionFunction(fine: any) {
    const sortedByMarketCap = py.sorted(fine, (x: any) => x.marketCap, true);
    // take the top entries from our sorted collection
    return py.list(py.slice(sortedByMarketCap, null, this.numberOfSymbolsFine)).map((x: any) => x.symbol);
  }

  onData(data: Slice) {
    if (this.changes == null) {
      return;
    }
    // liquidate removed securities
    for (const security of py.iter(this.changes.removedSecurities)) {
      if (security.invested) {
        this.liquidate(security.symbol);
        this.debug(py.add("Liquidated Stock: ", py.str(security.symbol.value)));
      }
    }
    // we want 50% allocation in each security in our universe
    for (const security of py.iter(this.changes.addedSecurities)) {
      if (security.fundamentals.earningRatios.equityPerShareGrowth.oneYear > 0.25) {
        this.setHoldings(security.symbol, 0.5);
        this.debug(py.add("Purchased Stock: ", py.str(security.symbol.value)));
      }
    }
    this.changes = null;
  }

  // this event fires whenever we have changes to our universe
  onSecuritiesChanged(changes: SecurityChanges) {
    this.changes = changes;
  }
}
