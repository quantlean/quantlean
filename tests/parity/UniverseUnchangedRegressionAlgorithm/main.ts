// Port of Algorithm.Python/UniverseUnchangedRegressionAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/UniverseUnchangedRegressionAlgorithm.cs.
import * as py from '../_prelude/py';

export class UniverseUnchangedRegressionAlgorithm extends QCAlgorithm {
  declare numberOfSymbolsFine: any;

  initialize() {
    this.universeSettings.resolution = Resolution.Daily;
    // Order margin value has to have a minimum of 0.5% of Portfolio value, allows filtering out small trades and reducing fees.
    // Commented so regression algorithm is more sensitive
    // self.settings.minimum_order_margin_portfolio_percentage = 0.005
    this.setStartDate(2014, 3, 25);
    this.setEndDate(2014, 4, 7);
    this.setAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 }), 0.025, null!));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
    this.addUniverse(this.coarseSelectionFunction.bind(this), this.fineSelectionFunction.bind(this));
    this.numberOfSymbolsFine = 2;
  }

  coarseSelectionFunction(coarse: any) {
    let tickers: any;
    if (py.dateOf(this.time) <= py.date(2014, 3, 26)) {
      tickers = ["AAPL", "AIG", "IBM"];
      return py.list(tickers).map((x: any) => QCSymbol.create(x, SecurityType.Equity, Market.USA));
    }
    // will skip fine selection
    return Universe.Unchanged;
  }

  fineSelectionFunction(fine: any) {
    let sortedByPeRatio: any;
    if (py.eq(py.dateOf(this.time), py.date(2014, 3, 25))) {
      sortedByPeRatio = py.sorted(fine, (x: any) => x.valuationRatios.peRatio, true);
      return py.list(py.slice(sortedByPeRatio, null, this.numberOfSymbolsFine)).map((x: any) => x.symbol);
    }
    // the second selection will return unchanged, the following fine selection will be skipped
    return Universe.Unchanged;
  }

  // assert security changes, throw if called more than once
  onSecuritiesChanged(changes: SecurityChanges) {
    const addedSymbols = py.list(changes.addedSecurities).map((x: any) => x.symbol);
    if ((py.len(changes.addedSecurities) !== 2 || !py.eq(py.dateOf(this.time), py.date(2014, 3, 25)) || !py.contains(addedSymbols, QCSymbol.create("AAPL", SecurityType.Equity, Market.USA)) || !py.contains(addedSymbols, QCSymbol.create("IBM", SecurityType.Equity, Market.USA)))) {
      throw Object.assign(new Error("Unexpected security changes"), { name: "ValueError" });
    }
    this.log(`OnSecuritiesChanged(${py.str(this.time)}):: ${changes}`);
  }
}
