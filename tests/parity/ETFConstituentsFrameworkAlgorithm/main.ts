// Port of Algorithm.Python/ETFConstituentsFrameworkAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentsFrameworkAlgorithm.cs.
import * as py from '../_prelude/py';

export class ETFConstituentsFrameworkAlgorithm extends QCAlgorithm {
  initialize() {
    let symbol: any;
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2020, 12, 7);
    this.setCash(100000);
    this.universeSettings.resolution = Resolution.Daily;
    symbol = QCSymbol.create("SPY", SecurityType.Equity, Market.USA);
    this.addUniverseSelection(new ETFConstituentsUniverseSelectionModel(symbol, this.universeSettings, this.etfConstituentsFilter.bind(this)));
    this.addAlpha(new ConstantAlphaModel(InsightType.Price, InsightDirection.Up, py.timedelta({ days: 1 })));
    this.setPortfolioConstruction(new EqualWeightingPortfolioConstructionModel());
  }

  etfConstituentsFilter(constituents: Iterable<ETFConstituentUniverse>) {
    let selected: any;
    selected = py.slice(py.sorted(py.list(constituents).filter((c: any) => c.weight).map((c: any) => c), (c: any) => c.weight, true), null, 8);
    return py.list(selected).map((c: any) => c.symbol);
  }
}
