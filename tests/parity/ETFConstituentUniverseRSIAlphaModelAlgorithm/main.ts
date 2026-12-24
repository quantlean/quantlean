// Port of Algorithm.Python/ETFConstituentUniverseRSIAlphaModelAlgorithm.py (draft by scripts/py2ts.py, then hand edited) Expected statistics: Algorithm.CSharp/ETFConstituentUniverseRSIAlphaModelAlgorithm.cs.
import * as py from '../_prelude/py';

export class ETFConstituentUniverseRSIAlphaModelAlgorithm extends QCAlgorithm {
  // <summary>
  // Initialize the data and resolution required, as well as the cash and start-end dates for your algorithm. All algorithms must be initialized.
  // </summary>
  initialize() {
    this.setStartDate(2020, 12, 1);
    this.setEndDate(2021, 1, 31);
    this.setCash(100000);
    this.setAlpha(new ConstituentWeightedRsiAlphaModel());
    this.setPortfolioConstruction(new InsightWeightingPortfolioConstructionModel());
    this.setExecution(new ImmediateExecutionModel());
    const spy = this.addEquity("SPY", Resolution.Hour).symbol;
    // We load hourly data for ETF constituents in this algorithm
    this.universeSettings.resolution = Resolution.Hour;
    this.settings.minimumOrderMarginPortfolioPercentage = 0.01;
    this.addUniverse(this.universe.etf(spy, this.universeSettings, this.filterEtfConstituents.bind(this)));
  }

  // <summary>
  // Filters ETF constituents
  // </summary>
  // <param name="constituents">ETF constituents</param>
  // <returns>ETF constituent Symbols that we want to include in the algorithm</returns>
  filterEtfConstituents(constituents: any) {
    return py.list(constituents).filter((i: any) => (i.weight != null && i.weight >= 0.001)).map((i: any) => i.symbol);
  }
}

export class ConstituentWeightedRsiAlphaModel extends AlphaModel {
  declare rsiSymbolData: any;

  constructor(maxTrades: any = null) {
    super();
    this.rsiSymbolData = new Map<any, any>();
  }

  update(algorithm: QCAlgorithm, data: Slice) {
    let constituentData: any;
    let constituent: any;
    let averageLoss: any;
    let averageGain: any;
    let direction: any;
    const algoConstituents: any[] = [];
    for (const barSymbol of py.keys(data.bars)) {
      if (!(py.truthy(py.getItem(algorithm.securities, barSymbol).cache.hasData(ETFConstituentUniverse)))) {
        continue;
      }
      constituentData = py.getItem(algorithm.securities, barSymbol).cache.getData(ETFConstituentUniverse);
      algoConstituents.push(constituentData);
    }
    if ((py.len(algoConstituents) === 0 || py.len(data.bars) === 0)) {
      return [];
    }
    const constituents = new Map(py.list(algoConstituents).map((i: any) => [i.symbol, i]));
    for (const bar of py.values(data.bars)) {
      if (!py.contains(constituents, bar.symbol)) {
        continue;
      }
      if (!py.contains(this.rsiSymbolData, bar.symbol)) {
        constituent = py.getItem(constituents, bar.symbol);
        py.setItem(this.rsiSymbolData, bar.symbol, new SymbolData(bar.symbol, algorithm, constituent, 7));
      }
    }
    const allReady = py.all(py.list(py.values(this.rsiSymbolData)).map((sd: any) => sd.rsi.isReady));
    if (!allReady) {
      return [];
    }
    const insights: any[] = [];
    for (const [symbol, symbolData] of py.items(this.rsiSymbolData)) {
      averageLoss = symbolData.rsi.averageLoss.current.value;
      averageGain = symbolData.rsi.averageGain.current.value;
      // If we've lost more than gained, then we think it's going to go down more
      direction = (averageLoss > averageGain ? InsightDirection.Down : InsightDirection.Up);
      // Set the weight of the insight as the weight of the ETF's
      // holding. The InsightWeightingPortfolioConstructionModel
      // will rebalance our portfolio to have the same percentage
      // of holdings in our algorithm that the ETF has.
      insights.push(Insight.price(symbol, py.timedelta({ days: 1 }), direction, py.float((direction === InsightDirection.Down ? averageLoss : averageGain)), undefined, undefined, py.float(symbolData.constituent.weight)));
    }
    return insights;
  }
}

export class SymbolData {
  declare constituent: any;
  declare rsi: any;
  declare symbol: any;

  constructor(symbol: any, algorithm: any, constituent: any, period: any) {
    this.symbol = symbol;
    this.constituent = constituent;
    this.rsi = algorithm.rsi(symbol, period, MovingAverageType.Exponential, Resolution.Hour);
  }
}
